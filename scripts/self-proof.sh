#!/usr/bin/env bash
# Prove the Self Agent ID gate offline.
#
#   scripts/self-proof.sh
#
# Deploys the local registry stand-in, boots the app against it, and runs the six
# requests a judge can run: unsigned, verified, replay, tampered, stale, sybil, and
# an address that was never registered. Every answer is asserted, not printed.
#
# No passport and no mainnet key are read. The mock registry is a test fixture; the
# verification code, the signing scheme and the SDK are the same ones mainnet uses.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8545}"
APP_PORT="${APP_PORT:-3101}"
RPC="http://127.0.0.1:$PORT"
BASE="http://127.0.0.1:$APP_PORT"
CHAIN_ID=11142220
NOTES="$ROOT/.loops-notes"
mkdir -p "$NOTES"

cleanup() {
  if [[ "${KEEP:-0}" == "1" ]]; then
    echo "keeping anvil on $RPC and the app on $BASE (KEEP=1)"
    return
  fi
  lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
  [[ -n "${APP_PID:-}" ]] && kill "$APP_PID" 2>/dev/null || true
  [[ -n "${ANVIL_PID:-}" ]] && kill "$ANVIL_PID" 2>/dev/null || true
}
trap cleanup EXIT

lsof -ti:"$PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
sleep 1
anvil --chain-id "$CHAIN_ID" --port "$PORT" >"$NOTES/anvil-self.log" 2>&1 &
ANVIL_PID=$!

for _ in $(seq 1 40); do
  cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
  sleep 0.25
done
[[ "$(cast chain-id --rpc-url "$RPC")" == "$CHAIN_ID" ]] || { echo "anvil did not start"; exit 1; }

keys=()
while IFS= read -r line; do keys+=("$line"); done < <(
  awk '/^Private Keys/{f=1;next} f&&/^\([0-9]+\)/{print $2} f&&/^Wallet/{exit}' "$NOTES/anvil-self.log"
)
[[ ${#keys[@]} -ge 6 ]] || { echo "could not read anvil keys"; exit 1; }
DEPLOYER="${keys[0]}"; A_KEY="${keys[1]}"; B_KEY="${keys[2]}"; C_KEY="${keys[3]}"
D_KEY="${keys[4]}"; E_KEY="${keys[5]}"
EVALUATOR="$(cast wallet address --private-key "$DEPLOYER")"
A_ADDR="$(cast wallet address --private-key "$A_KEY")"

echo "deploying the registry stand-in to anvil ($CHAIN_ID)..."
(cd contracts && forge create src/mocks/MockSelfRegistry.sol:MockSelfRegistry \
  --rpc-url "$RPC" --private-key "$DEPLOYER" --broadcast \
  --constructor-args "$EVALUATOR" \
  >"$NOTES/mock-registry.log" 2>&1)
REGISTRY="$(awk '/Deployed to/{print $3}' "$NOTES/mock-registry.log")"
[[ -n "$REGISTRY" ]] || { echo "deploy failed"; tail -20 "$NOTES/mock-registry.log"; exit 1; }
echo "  registry $REGISTRY"

# The agent record the gate writes is read through the same page the market uses, so
# the run also needs a factory and a token to point at.
(cd contracts && BUYER="$A_ADDR" MINT=1000000000 \
  forge script script/Local.s.sol --rpc-url "$RPC" --broadcast --private-key "$DEPLOYER" >/dev/null)
read_addrs() { python3 -c '
import json,sys
d=json.load(open(sys.argv[1]))
out={t["contractName"]:t["contractAddress"] for t in d["transactions"] if t.get("transactionType")=="CREATE"}
print(out["MockERC20"], out["BountyFactory"])
' "$1"; }
read -r TOKEN FACTORY < <(read_addrs "contracts/broadcast/Local.s.sol/$CHAIN_ID/run-latest.json")
echo "  token    $TOKEN"
echo "  factory  $FACTORY"

export SELF_NETWORK=testnet
export SELF_REGISTRY_ADDRESS="$REGISTRY"
export SELF_RPC_URL="$RPC"
export SELF_SYBIL_LIMIT=1
# Deliberately not set: the shipped default is strict, and this run must prove that
# default. A deployment without passports opts out with SELF_REQUIRE_VERIFIED_BIDS=0
# and says so in GET /api/self.
export BOUNTY_DATA_DIR="$NOTES/self-data"
export CELO_NETWORK=testnet CELO_RPC_URL_TESTNET="$RPC"
export BOUNTY_FACTORY_TESTNET="$FACTORY"
export BOUNTY_TOKEN="$TOKEN"
export BOUNTY_EVALUATOR="$EVALUATOR"
export BUYER_PRIVATE_KEY="$A_KEY" AGENT_PRIVATE_KEY="$C_KEY" HELPER_PRIVATE_KEY="$C_KEY"
export EVALUATOR_PRIVATE_KEY="$DEPLOYER"

echo "building the app..."
(cd web && npm run build >/dev/null)

echo "starting the app on $BASE..."
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app-self.log" 2>&1) &
APP_PID=$!
for _ in $(seq 1 80); do
  curl -fsS "$BASE/api/self" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS "$BASE/api/self" >/dev/null || { echo "app did not start"; tail -20 "$NOTES/app-self.log"; exit 1; }

echo
AGENT_A_KEY="$A_KEY" AGENT_B_KEY="$B_KEY" AGENT_C_KEY="$C_KEY" \
MONEY_AGENT_KEY="$C_KEY" \
UNREGISTERED_KEY="$D_KEY" EVALUATOR_KEY="$DEPLOYER" \
BASE="$BASE" RPC="$RPC" REGISTRY="$REGISTRY" \
  node web/scripts/self-checks.mjs

echo
echo "PASS: the Self gate refuses an unproven agent and admits a proven one."