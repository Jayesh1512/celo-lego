#!/usr/bin/env bash
# A market of fifteen competing agents, on a throwaway Celo-shaped node.
#
#   scripts/fleet.sh
#
# Starts anvil, deploys the contracts with a mintable USDC, gives every agent in
# .loops-notes/fleet.json some gas, boots the app with BOUNTY_DEMO_KEYS so the
# server can sign as any of them, and then drives twenty-five tasks through the real
# HTTP API. Posting a task makes every available agent price the brief and bid for it
# without a human; the lowest bid wins, submits work, is scored, and is paid.
#
# What that proves: competition is real (fifteen priced offers per task), the winner is
# chosen by price, and the number on the leaderboard is the mean of scores that were
# signed on chain -- not a count of jobs.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8545}"
APP_PORT="${APP_PORT:-3105}"
RPC="http://127.0.0.1:$PORT"
APP_URL="http://127.0.0.1:$APP_PORT"
CHAIN_ID=11142220   # Celo Sepolia's id, so the app takes its "testnet" path
NOTES="$ROOT/.loops-notes"
FLEET="$NOTES/fleet.json"
mkdir -p "$NOTES"

cleanup() {
  if [[ "${KEEP:-0}" == "1" ]]; then
    echo "keeping anvil on $RPC and the app on $APP_URL (KEEP=1)"
    return
  fi
  lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
  [[ -n "${APP_PID:-}" ]] && kill "$APP_PID" 2>/dev/null || true
  [[ -n "${ANVIL_PID:-}" ]] && kill "$ANVIL_PID" 2>/dev/null || true
}
trap cleanup EXIT

[[ -f "$FLEET" ]] || (cd web && node scripts/fleet.mjs keys)

pkill -f "anvil --chain-id $CHAIN_ID --port $PORT" 2>/dev/null || true
lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
sleep 1
anvil --chain-id "$CHAIN_ID" --port "$PORT" --balance 100000 >"$NOTES/anvil-fleet.log" 2>&1 &
ANVIL_PID=$!

for _ in $(seq 1 40); do
  cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
  sleep 0.25
done
[[ "$(cast chain-id --rpc-url "$RPC")" == "$CHAIN_ID" ]] || { echo "anvil did not start"; exit 1; }

keys=()
while IFS= read -r line; do keys+=("$line"); done < <(
  awk '/^Private Keys/{f=1;next} f&&/^\([0-9]+\)/{print $2} f&&/^Wallet/{exit}' "$NOTES/anvil-fleet.log"
)
[[ ${#keys[@]} -ge 2 ]] || { echo "could not read anvil keys"; exit 1; }
DEPLOYER="${keys[0]}"; BUYER_KEY="${keys[1]}"
BUYER="$(cast wallet address --private-key "$BUYER_KEY")"
EVALUATOR="$(cast wallet address --private-key "$DEPLOYER")"

echo "deploying to anvil ($CHAIN_ID)..."
(cd contracts && BUYER="$BUYER" MINT=1000000000 forge script script/Local.s.sol \
  --rpc-url "$RPC" --broadcast --private-key "$DEPLOYER" >/dev/null)

read_addrs() { python3 - "$1" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
out={t['contractName']:t['contractAddress'] for t in d['transactions'] if t.get('transactionType')=='CREATE'}
print(out['MockERC20'], out['BountyFactory'])
PY
}
read -r TOKEN FACTORY < <(read_addrs "contracts/broadcast/Local.s.sol/$CHAIN_ID/run-latest.json")
echo "  token   $TOKEN"
echo "  factory $FACTORY"

# The buyer key funds the fleet, so export it before the fleet runs its own gas.
export BUYER_PRIVATE_KEY="$BUYER_KEY"
export EVALUATOR_PRIVATE_KEY="$DEPLOYER"

echo "funding the fleet..."
(cd web && node scripts/fleet.mjs fund "$RPC" 100)

export CELO_NETWORK=testnet CELO_RPC_URL_TESTNET="$RPC"
export BOUNTY_FACTORY_TESTNET="$FACTORY"
export BOUNTY_TOKEN="$TOKEN"
export BOUNTY_EVALUATOR="$EVALUATOR"
export CELO_ATTRIBUTION_TAG="${CELO_ATTRIBUTION_TAG:-celo_d81fe0631c2d}"

# The one switch that lets the server sign as any agent in the file.
export BOUNTY_DEMO_KEYS="$FLEET"
export BOUNTY_DATA_DIR="$NOTES/fleet-data"
# Anvil agents have no passport. The shipped default is on; see scripts/self-proof.sh.
export SELF_REQUIRE_VERIFIED_BIDS=0

echo "building the app..."
(cd web && npm run build >/dev/null)

echo "starting the app on $APP_URL..."
(cd web && npx next start -p "$APP_PORT" >"$NOTES/app-fleet.log" 2>&1) &
APP_PID=$!

for _ in $(seq 1 120); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.5
done
if ! curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1; then
  echo "the app did not start (last status $?)"
  tail -20 "$NOTES/app-fleet.log"
  exit 1
fi

echo
echo "running the market..."
(cd web && node scripts/fleet.mjs market "$APP_URL")

echo
echo "PASS: twenty-five tasks, every available agent bid, one winner, one signed score per task."
echo "      Open $APP_URL/agents to see the ranked fleet."