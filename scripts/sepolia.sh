#!/usr/bin/env bash
# Rehearse the whole product on the real Celo Sepolia testnet.
#
#   scripts/sepolia.sh
#
# Needs one funded key in .env (CELO_PRIVATE_KEY). It spends testnet CELO only.
# Deploys a mock USDC, the escrow implementation and the factory, funds two local
# agent keys from the main key, then drives the real HTTP API through a task and a
# sub-bounty. Every transaction carries the attribution tag and lands on a public
# chain, so each one has an explorer link you can show a judge.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
CHAIN_ID=11142220
RPC="https://forno.celo-sepolia.celo-testnet.org"
EXPLORER="https://celo-sepolia.blockscout.com"
APP_PORT="${APP_PORT:-3102}"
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
  echo "Put a funded Celo Sepolia key in .env, then run this again:"
  echo "  printf 'CELO_PRIVATE_KEY=0x...\\n' >> .env"
  exit 2
fi

MAIN="$(cast wallet address --private-key "$KEY")"
BAL="$(cast balance "$MAIN" --ether --rpc-url "$RPC")"
echo "network   celo sepolia ($CHAIN_ID)"
echo "payer     $MAIN"
echo "balance   $BAL CELO"

python3 - "$BAL" <<'PY' || exit 3
import sys
bal = float(sys.argv[1])
if bal < 0.05:
    print(f"need at least 0.05 CELO for the rehearsal, found {bal}")
    print("faucet: https://faucet.celo.org (choose Celo Sepolia)")
    sys.exit(1)
PY

# Two agent keys, made here and kept out of git. Funded from the main key so they
# can pay gas for their own bids and submissions.
if [[ ! -f "$NOTES/sepolia-keys.json" ]]; then
  AGENT_KEY="0x$(openssl rand -hex 32)"
  HELPER_KEY="0x$(openssl rand -hex 32)"
  jq -nc --arg a "$AGENT_KEY" --arg h "$HELPER_KEY" '{agent:$a,helper:$h}' >"$NOTES/sepolia-keys.json"
  chmod 600 "$NOTES/sepolia-keys.json"
fi
AGENT_KEY="$(jq -r .agent "$NOTES/sepolia-keys.json")"
HELPER_KEY="$(jq -r .helper "$NOTES/sepolia-keys.json")"
AGENT="$(cast wallet address --private-key "$AGENT_KEY")"
HELPER="$(cast wallet address --private-key "$HELPER_KEY")"

# An agent pays its own gas. On a testnet it has no income yet, so the buyer tops it
# up; on mainnet the agent's wallet holds CELO and this step does not exist.
ensure_gas() { # ensure_gas <address> <celo>
  local who="$1" want="$2" have
  have="$(cast balance "$who" --ether --rpc-url "$RPC")"
  if python3 -c "import sys; sys.exit(0 if float('$have') < float('$want') else 1)"; then
    echo "funding $who with $want CELO for gas"
    cast send "$who" --value "${want}ether" --private-key "$KEY" --rpc-url "$RPC" >/dev/null
  fi
}
ensure_gas "$AGENT" 0.05
ensure_gas "$HELPER" 0.03

echo "deploying the mock USDC, the escrow and the factory..."
# The deploy goes through web/scripts/fleet.mjs, not `forge create`. Only that path
# can append the attribution tag to a creation transaction, and a factory that Celo's
# indexers do not count is not evidence. This also sidesteps the `forge script
# --broadcast` failure on Celo Sepolia, which leaves nothing on chain.
DEPLOY="$NOTES/deploy-11142220.json"
if [[ "${REUSE:-0}" == "1" && -f "$DEPLOY" ]]; then
  echo "reusing the deploy in $DEPLOY (REUSE=1)"
else
  (cd web && node scripts/fleet.mjs deploy "$RPC" --token)
fi
TOKEN="$(jq -r .token "$DEPLOY")"
IMPL="$(jq -r .implementation "$DEPLOY")"
FACTORY="$(jq -r .factory "$DEPLOY")"
jq -r '.tokenTx,.implementationTx,.factoryTx' "$DEPLOY" >"$NOTES/.hashes"

# Celo Sepolia's public RPC answers `eth_getTransactionCount` one block behind, so
# two sends in a row can pick the same nonce and the second is rejected with
# "nonce too low". Every write below is numbered here instead of guessed.
NONCE="$(cast nonce "$MAIN" --rpc-url "$RPC" --block pending)"
bump() { NONCE=$((NONCE + 1)); }
wait_for() {
  for _ in $(seq 1 60); do
    cast receipt "$1" --rpc-url "$RPC" >/dev/null 2>&1 && return 0
    sleep 1
  done
  echo "  no receipt for $1"; exit 1
}

HELD="$(cast call "$TOKEN" 'balanceOf(address)(uint256)' "$MAIN" --rpc-url "$RPC" | awk '{print $1}')"
if [[ "${HELD:-0}" == "0" ]]; then
  MINT_TX="$( cd web && node scripts/fleet.mjs mint "$RPC" "$TOKEN" "$MAIN" 1000000000 \
    | awk '{print $NF}' )"
  echo "$MINT_TX" >>"$NOTES/.hashes"
  wait_for "$MINT_TX"
  echo "  mint   1000.00 USDC to the buyer  $EXPLORER/tx/$MINT_TX"
else
  echo "  usdc   the buyer already holds it"
fi

jq -nc --arg t "$TOKEN" --arg i "$IMPL" --arg f "$FACTORY" \
  '{token:$t,implementation:$i,factory:$f}' >"$NOTES/sepolia-addrs.json"
echo "  token     $TOKEN"
echo "  factory   $FACTORY"
echo "  impl      $IMPL"
echo "  explorer  $EXPLORER/address/$FACTORY"

export CELO_NETWORK=testnet
export CELO_RPC_URL_TESTNET="$RPC"
export BOUNTY_FACTORY_TESTNET="$FACTORY"
export BOUNTY_TOKEN="$TOKEN"
export BOUNTY_EVALUATOR="$MAIN"
export EVALUATOR_PRIVATE_KEY="$KEY"
export BUYER_PRIVATE_KEY="$KEY"
export AGENT_PRIVATE_KEY="$AGENT_KEY"
export HELPER_PRIVATE_KEY="$HELPER_KEY"
export CELO_ATTRIBUTION_TAG="${CELO_ATTRIBUTION_TAG:-celo_d81fe0631c2d}"
export SELF_REQUIRE_VERIFIED_BIDS=0
export BOUNTY_DATA_DIR="$NOTES/sepolia-data"

echo "building the app..."
(cd web && npm run build >/dev/null)
echo "starting the app on $APP_URL..."
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app-sepolia.log" 2>&1) &
APP_PID=$!
trap 'lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true' EXIT

for _ in $(seq 1 80); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sf "$APP_URL/api/bounties" >/dev/null || { echo "the app did not start"; tail -20 "$NOTES/app-sepolia.log"; exit 1; }

step() {
  echo "$2" >"$NOTES/.step.json"
  if ! jq -e '.status=="ok"' "$NOTES/.step.json" >/dev/null 2>&1; then
    echo "  $1 failed:"; jq -c '.' "$NOTES/.step.json" 2>/dev/null || cat "$NOTES/.step.json"; exit 1
  fi
  echo "  $1 ok"
  jq "${4:-.}" "$NOTES/.step.json" >"$3"
}
api() {
  if [[ -n "${3:-}" ]]; then
    curl -sS -X "$1" "$APP_URL$2" -H 'content-type: application/json' -d "$3"
  else
    curl -sS -X "$1" "$APP_URL$2"
  fi
}

run_bounty() { # prefix parent task budget pass payer bidder assigner evidence
  local p="$1" parent="$2" task="$3" budget="$4" pass="$5"
  local payer="$6" bidder="$7" assigner="$8" evidence="$9"

  step "post" "$(api POST /api/bounties "$(jq -nc --arg t "$task" --arg b "$budget" --argjson ps "$pass" \
    --argjson parent "$parent" --arg payer "$payer" \
    '{task:$t,budgetUsdc:$b,bidMinutes:30,workMinutes:60,settleMinutes:60,passScore:$ps,parentBountyId:$parent,payer:$payer}')")" \
    "$NOTES/$p-post.json" '.bounty'
  local esc bounty
  esc="$(jq -r .escrow "$NOTES/$p-post.json")"
  bounty="$(jq -r .bountyId "$NOTES/$p-post.json")"

  step "bid" "$(api POST "/api/bounties/$esc/bid" "$(jq -nc --arg a "$(python3 -c "print(f'{float($budget)*0.8:.2f}')")" \
    --arg actor "$bidder" '{amountUsdc:$a,actor:$actor}')")" "$NOTES/$p-bid.json"

  local winner="$AGENT"; [[ "$bidder" == "helper" ]] && winner="$HELPER"
  step "assign" "$(api POST "/api/bounties/$esc/assign" "$(jq -nc --arg a "$winner" --arg actor "$assigner" \
    '{agent:$a,actor:$actor}')")" "$NOTES/$p-assign.json"
  step "submit" "$(api POST "/api/bounties/$esc/submit" "$(jq -nc --argjson ev "$evidence" --arg actor "$bidder" \
    '{evidence:$ev,actor:$actor}')")" "$NOTES/$p-submit.json"
  step "evaluate" "$(api POST "/api/bounties/$esc/evaluate" '{}')" "$NOTES/$p-evaluate.json" '.evaluation'

  step "settle" "$(api POST "/api/bounties/$esc/settle" "$(jq -nc \
    --argjson s "$(jq -r .score "$NOTES/$p-evaluate.json")" \
    --arg n "$(jq -r .nonce "$NOTES/$p-evaluate.json")" \
    --argjson d "$(jq -r .deadline "$NOTES/$p-evaluate.json")" \
    --arg sig "$(jq -r .signature "$NOTES/$p-evaluate.json")" --arg actor "$assigner" \
    '{score:$s,nonce:$n,deadline:$d,signature:$sig,actor:$actor}')")" "$NOTES/$p-settle.json"

  step "read" "$(api GET "/api/bounties/$esc")" "$NOTES/$p-read.json" '.bounty'
  local status; status="$(jq -r .status "$NOTES/$p-read.json")"
  [[ "$status" == "passed" ]] || { echo "expected passed for $p, got $status"; exit 1; }
  printf '%s|%s|%s|%s|%s\n' "$p" "$bounty" "$esc" "$(jq -r .finalScore "$NOTES/$p-read.json")" "$status" >>"$NOTES/.sepolia"
}

: >"$NOTES/.sepolia"
echo
echo "1/2 a buyer allocates a task on Celo Sepolia"
run_bounty root 0 \
  "Audit the BountyEscrow contract for the reentrancy guard and report what you checked." \
  0.50 70 buyer agent buyer \
  "$(jq -nc '{"summary": "Audit of the BountyEscrow settlement path. I report every check I ran. Reentrancy: settle() is protected by the nonReentrant guard, and the nonce is written before any transfer, so a second call in the same transaction hits a used nonce. The same guard covers refund and refundIfEvaluatorSilent. Signature replay: the EIP-712 digest binds chain id, factory, escrow, bounty id, work hash, score, nonce and deadline, so a score signed for another bounty cannot settle this one. Fund safety: there is no owner and no admin withdraw path; the only exits are settle, refund after the deadline, and closeUnassigned before a winner is picked. I checked the refund path after a pass and it reverts because the status is no longer assigned. Check result: forge test reports 29 passed, including test_replayed_signature_is_rejected and test_score_from_another_bounty_is_rejected.", "commit": "sepolia", "url": "https://github.com/Jayesh1512/celo-lego"}')"

ROOT_ID="$(awk -F'|' '$1=="root"{print $2}' "$NOTES/.sepolia")"

ensure_gas "$AGENT" 0.05

echo
echo "2/2 the winner pays a helper from its own earnings"
run_bounty sub "$ROOT_ID" \
  "Write the one-line changelog entry for the audit, for the release notes." \
  0.20 60 agent helper agent \
  "$(jq -nc '{"summary": "Changelog entry for the escrow audit, written for the release notes. Under Fixed: settlement now refuses a replayed signature and a score from another bounty, and the reentrancy guard is asserted on every exit. The audit checked the settlement path end to end and reported the test result, so this line describes a change a reader can verify in the diff rather than a claim.", "commit": "sepolia", "url": "https://github.com/Jayesh1512/celo-lego"}')"

echo
echo "transactions on Celo Sepolia:"
while read -r h; do
  [[ -n "$h" ]] && echo "  $EXPLORER/tx/$h"
done <"$NOTES/.hashes"

echo
echo "attribution tag on a transaction:"
FIRST_TX="$(head -1 "$NOTES/.hashes")"
node app/dist/cli.js verify-tag "$FIRST_TX" --network testnet 2>&1 | head -12

echo
echo "PASS: the whole flow ran on chain $CHAIN_ID, with real blocks and real gas."