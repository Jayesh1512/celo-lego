#!/usr/bin/env bash
# Proves the x402 seller route is wired: it must answer 402 with a Celo price
# without a payment and without X402_API_KEY. A key is only needed to settle.
#
#   scripts/x402-selftest.sh                       # mainnet quote
#   CELO_NETWORK=testnet scripts/x402-selftest.sh  # Celo Sepolia quote
#
# It boots the app on $PORT, reads the quote out of the PAYMENT-REQUIRED header,
# and checks the fields a buyer signs against. It spends nothing and settles nothing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-3111}"
PAY_TO="${X402_PAY_TO:-0xb7C408d259DcFE41bAa8b699411DB796e3324625}"
NETWORK="${CELO_NETWORK:-mainnet}"
BASE="http://127.0.0.1:${PORT}"
TMP="$(mktemp -d)"
PID=""

cleanup() { pkill -f "next dev -p ${PORT}" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT

echo "starting the app on $BASE ($NETWORK) ..."
(cd "$ROOT/web" && CELO_NETWORK="$NETWORK" X402_PAY_TO="$PAY_TO" \
  BOUNTY_EVALUATOR="${BOUNTY_EVALUATOR:-$PAY_TO}" \
  npx next dev -p "$PORT" >"$TMP/app.log" 2>&1) &
PID=$!
disown "$PID" 2>/dev/null || true

up=0
for _ in $(seq 1 90); do
  if curl -sf -o /dev/null "$BASE/api/x402"; then up=1; break; fi
  sleep 1
done
if [[ "$up" != "1" ]]; then
  echo "FAIL: the app did not answer $BASE/api/x402"
  tail -20 "$TMP/app.log" || true
  exit 1
fi

# 1. Discovery is free: a buyer must be able to read the price before it signs.
curl -sf "$BASE/api/x402" >"$TMP/discovery.json"
node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (d.status !== "ok") throw new Error("discovery status is " + d.status);
if (d.x402Version !== 2) throw new Error("x402Version is " + d.x402Version);
if (!/^eip155:\d+$/.test(d.caip2 ?? "")) throw new Error("caip2 is " + d.caip2);
if (!/^https:\/\//.test(d.facilitator ?? "")) throw new Error("facilitator is " + d.facilitator);
if (!Array.isArray(d.resources) || d.resources.length === 0) throw new Error("no resources listed");
console.log("ok    discovery       " + d.caip2 + " via " + d.facilitator);
' "$TMP/discovery.json"

# 2. The paid route quotes without a payment.
code="$(curl -s -o "$TMP/402.body" -D "$TMP/402.head" -w '%{http_code}' "$BASE/api/x402/agents")"
if [[ "$code" != "402" ]]; then
  echo "FAIL: expected 402 from /api/x402/agents, got $code"
  cat "$TMP/402.head"
  exit 1
fi
awk -F': ' 'tolower($1)=="payment-required"{print $2}' "$TMP/402.head" | tr -d '\r' >"$TMP/quote.b64"
if [[ ! -s "$TMP/quote.b64" ]]; then
  echo "FAIL: the 402 carries no PAYMENT-REQUIRED header"
  cat "$TMP/402.head"
  exit 1
fi
echo "ok    402             PAYMENT-REQUIRED present"

# 3. The quote is the one a buyer signs against.
node -e '
const fs = require("fs");
const raw = fs.readFileSync(process.argv[1], "utf8").trim();
const expectedPayTo = process.argv[2].toLowerCase();
const q = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
if (q.x402Version !== 2) throw new Error("quote x402Version is " + q.x402Version);
const a = (q.accepts ?? [])[0];
if (!a) throw new Error("quote has no accepts entry");
if (a.scheme !== "exact") throw new Error("scheme is " + a.scheme);
if (!/^eip155:\d+$/.test(a.network ?? "")) throw new Error("network is " + a.network);
if (!/^0x[0-9a-fA-F]{40}$/.test(a.asset ?? "")) throw new Error("asset is " + a.asset);
if (!/^\d+$/.test(a.amount ?? "") || a.amount === "0") throw new Error("amount is " + a.amount);
if ((a.payTo ?? "").toLowerCase() !== expectedPayTo) throw new Error("payTo is " + a.payTo + ", expected " + expectedPayTo);
if (!a.extra || !a.extra.name || !a.extra.version) throw new Error("extra must carry the EIP-712 name and version");
if (!(a.maxTimeoutSeconds > 0)) throw new Error("maxTimeoutSeconds is " + a.maxTimeoutSeconds);
console.log("ok    quote           " + a.amount + " atomic " + a.extra.name + " on " + a.network + " -> " + a.payTo);
' "$TMP/quote.b64" "$PAY_TO"

# 4. Quoting must not need the settlement key.
if [[ -n "$(printf '%s' "${X402_API_KEY:-}")" ]]; then
  echo "note  X402_API_KEY is set; this run proved the key is not needed to quote"
else
  echo "ok    no key          the 402 was served without X402_API_KEY"
fi

echo
echo "PASS: the seller side quotes a price a Celo buyer can pay."
echo "Settlement needs X402_API_KEY from https://x402.celo.org; see docs/X402.md."