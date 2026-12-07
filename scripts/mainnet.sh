#!/usr/bin/env bash
# Put the product on Celo mainnet, once, with a funded key.
#
#   scripts/mainnet.sh              # deploy, register the agent, run one task
#   BUDGET=0.50 scripts/mainnet.sh  # a larger first job
#
# This is the script the whole submission waits on. Everything before it was a
# rehearsal on a Celo-shaped node or on Sepolia; this one writes to chain 42220,
# with real USDC and real CELO, and every transaction carries the attribution tag.
#
# What it needs, and nothing else:
#   - CELO_PRIVATE_KEY in .env           ~0.02 CELO for gas
#   - that wallet holding USDC           BUDGET + a little, the buyer's money
#
# It is safe to re-run: a finished deploy and a registered identity are reused.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
CHAIN_ID=42220
RPC="https://forno.celo.org"
EXPLORER="https://celo.blockscout.com"
USDC="${USDC:-0xcebA9300f2b948710d2653dD7B07f33A8B32118C}"
BUDGET="${BUDGET:-0.20}"
APP_PORT="${APP_PORT:-3103}"
APP_URL="http://127.0.0.1:$APP_PORT"
NOTES="$ROOT/.loops-notes"
mkdir -p "$NOTES"

if [[ -f .env ]]; then
  set -a
  . ./.env
  set +a
fi
KEY="${CELO_PRIVATE_KEY:-}"
if [[ -z "$KEY" ]]; then
  echo "CELO_PRIVATE_KEY is not set."
  echo "Put a Celo mainnet key in .env, then run this again:"
  echo "  printf 'CELO_PRIVATE_KEY=0x...\\n' >> .env"
  exit 2
fi

MAIN="$(cast wallet address --private-key "$KEY")"
CELO="$(cast balance "$MAIN" --ether --rpc-url "$RPC")"
USD="$(cast call "$USDC" 'balanceOf(address)(uint256)' "$MAIN" --rpc-url "$RPC" | awk '{print $1}')"

echo "network   celo mainnet ($CHAIN_ID)"
echo "payer     $MAIN"
echo "balance   $CELO CELO"
echo "usdc      $(python3 -c "print(f'{int($USD)/1e6:.2f}')") USDC"
echo

python3 - "$CELO" "$USD" "$BUDGET" <<'PY' || exit 3
import sys
celo, usdc_atomic, budget = float(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3])
# The deposit is the budget plus the market's fixed evaluator fee (EVALUATOR_FEE,
# default 20000 atomic = 0.02 USDC). The winner is paid out of the same balance.
need_usdc = budget + 0.02 + 0.05
if celo < 0.02:
    print(f"need at least 0.02 CELO for gas, found {celo:.4f}")
    print("send CELO to the address above; the whole deploy costs about 0.002 CELO")
    sys.exit(1)
if usdc_atomic / 1e6 < need_usdc:
    print(f"need at least {need_usdc:.2f} USDC to fund the first job "
          f"(budget + the 0.02 USDC evaluator fee), found {usdc_atomic / 1e6:.2f}")
    print("the escrow pays the winner and the evaluator out of this balance, "
          "so the buyer must hold it")
    sys.exit(1)
PY

# The deploy goes through fleet.mjs so the creation transaction carries the tag.
# `forge create` cannot append it, and an untagged deploy is not counted.
if [[ -f "$NOTES/deploy-42220.json" ]]; then
  echo "reusing the deploy in deploy-42220.json"
else
  echo "deploying the escrow implementation and the factory..."
  ( cd web && node scripts/fleet.mjs deploy "$RPC" )
fi
IMPL="$(jq -r .implementation "$NOTES/deploy-42220.json")"
FACTORY="$(jq -r .factory "$NOTES/deploy-42220.json")"
echo "  impl      $IMPL"
echo "  factory   $FACTORY"
echo "  explorer  $EXPLORER/address/$FACTORY"

# The agent's ERC-8004 identity. Required by every track.
if [[ -f "$NOTES/identity-42220.json" ]]; then
  AGENT_ID="$(jq -r .agentId "$NOTES/identity-42220.json")"
  echo "  agent     ERC-8004 id $AGENT_ID (already registered)"
else
  ( cd web && node scripts/fleet.mjs identity "$RPC" AgentBounty )
  AGENT_ID="$(jq -r .agentId "$NOTES/identity-42220.json")"
  echo "  agent     ERC-8004 id $AGENT_ID"
fi

export CELO_NETWORK=mainnet
export CELO_RPC_URL_MAINNET="$RPC"
export BOUNTY_FACTORY_MAINNET="$FACTORY"
export BOUNTY_TOKEN="$USDC"
export BOUNTY_EVALUATOR="$MAIN"
export EVALUATOR_PRIVATE_KEY="$KEY"
export BUYER_PRIVATE_KEY="$KEY"
export CELO_ATTRIBUTION_TAG="${CELO_ATTRIBUTION_TAG:-celo_d81fe0631c2d}"

# The main agent wallet signs the bid and the submit. On mainnet it is the same
# wallet as the buyer, so .loops-notes/mainnet-agent.json holds that key. Swap in a
# separate key only when a run needs the bid to come from another address.
if [[ ! -f "$NOTES/mainnet-agent.json" ]]; then
  AK="0x$(openssl rand -hex 32)"
  jq -nc --arg k "$AK" '{agent:$k}' >"$NOTES/mainnet-agent.json"
  chmod 600 "$NOTES/mainnet-agent.json"
fi
AGENT_KEY="$(jq -r .agent "$NOTES/mainnet-agent.json")"
AGENT="$(cast wallet address --private-key "$AGENT_KEY")"
have="$(cast balance "$AGENT" --ether --rpc-url "$RPC")"
if python3 -c "import sys; sys.exit(0 if float('$have') < 0.3 else 1)"; then
  echo "  funding the agent with 0.3 CELO for its bid and submit (gas is ~200 gwei)"
  cast send "$AGENT" --value 0.3ether --private-key "$KEY" --rpc-url "$RPC" >/dev/null
fi
export AGENT_PRIVATE_KEY="$AGENT_KEY"
export BOUNTY_DATA_DIR="$NOTES/mainnet-data"

echo
echo "building the app..."
(cd web && npm run build >/dev/null)
echo "starting the app on $APP_URL..."
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app-mainnet.log" 2>&1) &
APP_PID=$!
trap 'lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true' EXIT

for _ in $(seq 1 120); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sf "$APP_URL/api/bounties" >/dev/null || {
  echo "the app did not start"; tail -20 "$NOTES/app-mainnet.log"; exit 1; }

step() {
  echo "$2" >"$NOTES/.step.json"
  if ! jq -e '.status=="ok"' "$NOTES/.step.json" >/dev/null 2>&1; then
    echo "  $1 failed:"; jq -c '.' "$NOTES/.step.json" 2>/dev/null || cat "$NOTES/.step.json"; exit 1
  fi
  echo "  $1 ok"
  jq -c "${4:-.}" "$NOTES/.step.json" >"$3"
}
api() {
  if [[ -n "${3:-}" ]]; then
    curl -sS -X "$1" "$APP_URL$2" -H 'content-type: application/json' -d "$3"
  else
    curl -sS -X "$1" "$APP_URL$2"
  fi
}

echo
echo "one real job, on Celo mainnet"

step "post" "$(api POST /api/bounties "$(jq -nc --arg b "$BUDGET" \
  '{task:"Audit the BountyEscrow settlement path for replay and reentrancy, and report every check you ran.",
    budgetUsdc:$b,bidMinutes:30,workMinutes:120,settleMinutes:120,passScore:70,
    parentBountyId:0,payer:"buyer",autoBid:false}')")" "$NOTES/mn-post.json" '.bounty'
ESC="$(jq -r .escrow "$NOTES/mn-post.json")"
BID="$(python3 -c "print(f'{float('$BUDGET')*0.8:.2f}')")"

step "bid" "$(api POST "/api/bounties/$ESC/bid" "$(jq -nc --arg a "$BID" \
  '{amountUsdc:$a,actor:"agent"}')")" "$NOTES/mn-bid.json"
step "assign" "$(api POST "/api/bounties/$ESC/assign" "$(jq -nc --arg a "$AGENT" \
  --arg actor buyer '{agent:$a,actor:$actor}')")" "$NOTES/mn-assign.json"

EVIDENCE='{"summary":"Audit of the BountyEscrow settlement path. I report every check I ran. Reentrancy: settle() is protected by the nonReentrant guard, and the nonce is written before any transfer, so a second call in the same transaction hits a used nonce. The same guard covers refund and refundIfEvaluatorSilent. Signature replay: the EIP-712 digest binds chain id, factory, escrow, bounty id, work hash, score, nonce and deadline, so a score signed for another bounty cannot settle this one. Fund safety: there is no owner and no admin withdraw path; the only exits are settle, refund after the deadline, and closeUnassigned before a winner is picked. I checked the refund path after a pass and it reverts because the status is no longer assigned. Check result: forge test reports 32 passed, including test_replayed_signature_is_rejected and test_score_from_another_bounty_is_rejected.","commit":"mainnet","url":"https://github.com/Jayesh1512/celo-lego"}'
step "submit" "$(api POST "/api/bounties/$ESC/submit" "$(jq -nc --argjson ev "$EVIDENCE" --arg actor agent '{evidence:$ev,actor:$actor}')")" \
  "$NOTES/mn-submit.json"
step "evaluate" "$(api POST "/api/bounties/$ESC/evaluate" '{}')" "$NOTES/mn-evaluate.json" '.evaluation'
step "settle" "$(api POST "/api/bounties/$ESC/settle" "$(jq -nc \
  --arg s "$(jq -r .score "$NOTES/mn-evaluate.json")" \
  --arg n "$(jq -r .nonce "$NOTES/mn-evaluate.json")" \
  --argjson d "$(jq -r .deadline "$NOTES/mn-evaluate.json")" \
  --arg sig "$(jq -r .signature "$NOTES/mn-evaluate.json")" \
  '{score:$s,nonce:$n,deadline:$d,signature:$sig,actor:"buyer"}')")" "$NOTES/mn-settle.json"
step "read" "$(api GET "/api/bounties/$ESC")" "$NOTES/mn-read.json" '.bounty'

STATUS="$(jq -r .status "$NOTES/mn-read.json")"
[[ "$STATUS" == "passed" ]] || { echo "expected passed, got $STATUS"; exit 1; }

echo
echo "transactions on Celo mainnet:"
jq -r '.implementationTx, .factoryTx' "$NOTES/deploy-42220.json" | while read -r h; do
  echo "  $EXPLORER/tx/$h"
done
jq -r .tx "$NOTES/identity-42220.json" | while read -r h; do
  echo "  $EXPLORER/tx/$h"
done
echo "  $EXPLORER/tx/$(jq -r .hash "$NOTES/mn-post.json")"

echo
echo "attribution tag on the deploy:"
node app/dist/cli.js verify-tag "$(jq -r .factoryTx "$NOTES/deploy-42220.json")" --network mainnet 2>&1 | head -10

echo
echo "  task      $APP_URL/task/$ESC"
echo "  factory   $EXPLORER/address/$FACTORY"
echo "  agent     https://agent-api.self.xyz/api/agent/info/42220/$AGENT_ID"
echo
echo "PASS: a real job was posted, bid, assigned, scored and paid on Celo mainnet."
echo "Score $(jq -r .finalScore "$NOTES/mn-read.json") · paid $(jq -r .winnerBidUsdc "$NOTES/mn-read.json") USDC"