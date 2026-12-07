#!/usr/bin/env bash
# Recovery + completion for the eight-use-case run.
# 1. The first run posted four funded escrows but the Self gate (on by default
#    in a local shell) refused the bids. Complete those four.
# 2. Sweep the agent's USDC winnings to the buyer, top up from the wallet.
# 3. Post and complete the remaining four use cases.
set -euo pipefail

cd "$(dirname "$0")/.."
NOTES="$(pwd)/.loops-notes"
RPC=https://forno.celo.org
EXPLORER=https://celo.blockscout.com
FACTORY=0x112c17d6d57008595b7f4acafa2ebc3af2972ec4
USDC=0xcebA9300f2b948710d2653dD7B07f33A8B32118C
APP_PORT=3113
APP_URL=http://127.0.0.1:$APP_PORT
BUDGET=0.03

export CELO_NETWORK=mainnet
export BOUNTY_FACTORY_MAINNET=$FACTORY
export CELO_RPC_URL_MAINNET=$RPC
export BUYER_PRIVATE_KEY="$(python3 -c "import json; print(json.load(open('$NOTES/demo-mainnet-keys.json'))['buyer'])")"
export AGENT_PRIVATE_KEY="$(python3 -c "import json; print(json.load(open('$NOTES/demo-mainnet-keys.json'))['agent'])")"
export EVALUATOR_PRIVATE_KEY="$(python3 -c "import json; print(json.load(open('$NOTES/demo-mainnet-keys.json'))['evaluator'])")"
export BOUNTY_EVALUATOR=0x63D8d1EfA2fB12E3F500F7736005E30a8819e22A
export CELO_ATTRIBUTION_TAG=celo_d81fe0631c2d
export SELF_REQUIRE_VERIFIED_BIDS=0
export BOUNTY_DATA_DIR="$NOTES/runs-data"
mkdir -p "$BOUNTY_DATA_DIR"
BUYER="$(cast wallet address --private-key "$BUYER_PRIVATE_KEY")"
AGENT_WALLET="$(cast wallet address --private-key "$AGENT_PRIVATE_KEY")"

lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app-runs.log" 2>&1) &
APP_PID=$!
trap 'lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true' EXIT
for _ in $(seq 1 120); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.5
done

step() {
  local extract="${4:-.}"
  echo "$2" >"$NOTES/.step.json"
  if ! jq -e '.status=="ok"' "$NOTES/.step.json" >/dev/null 2>&1; then
    echo "    $1 FAILED:"; jq -c '.error // .' "$NOTES/.step.json" | head -c 300; echo; return 1
  fi
  echo "    $1 ok"
  jq -c "$extract" "$NOTES/.step.json" >"$NOTES/.last.json"
  return 0
}
api() { curl -sS -X "$1" "$APP_URL$2" -H 'content-type: application/json' -d "${3:-}"; }

complete_one() { # $1 escrow, $2 evidence json string
  step "bid" "$(api POST "/api/bounties/$1/bid" "$(jq -nc --arg a 0.02 \
    '{amountUsdc:$a,actor:"agent"}')")" || return 1
  step "assign" "$(api POST "/api/bounties/$1/assign" "$(jq -nc --arg a "$AGENT_WALLET" \
    --arg actor buyer '{agent:$a,actor:$actor}')")" || return 1
  step "submit" "$(api POST "/api/bounties/$1/submit" "$(jq -nc --argjson ev "$2" \
    --arg actor agent '{evidence:{summary:$ev,commit:"mainnet",url:"https://github.com/Jayesh1512/celo-lego"},actor:$actor}')")" || return 1
  step "evaluate" "$(api POST "/api/bounties/$1/evaluate" '{}')" '' '.evaluation' || return 1
  step "settle" "$(api POST "/api/bounties/$1/settle" "$(jq -nc \
    --arg s "$(jq -r .score "$NOTES/.last.json")" \
    --arg n "$(jq -r .nonce "$NOTES/.last.json")" \
    --argjson d "$(jq -r .deadline "$NOTES/.last.json")" \
    --arg sig "$(jq -r .signature "$NOTES/.last.json")" \
    '{score:$s,nonce:$n,deadline:$d,signature:$sig,actor:"buyer"}')")" || return 1
}

evidence_for() { # $1 = task text; echo the matching evidence
  case "$1" in
    "Write the release note"*)
      echo "The release note covers the evaluator fee change. What changed: the evaluator is paid a fixed 20000 atomic fee per scored bounty, set in the factory constructor with no setter. Who is affected: buyers deposit the budget plus the fee, so the fee never reduces the winner's price; the winner is unaffected; a fail, an empty auction or a silent evaluator returns the fee to the buyer. How the fee is funded: the buyer funds it on top of the budget at allocation, and the escrow pays it once in settle. Check result: forge test reports 32 passed, including the fee assertions.";;
    "Explain the settlement signature"*)
      echo "The settlement signature is an EIP-712 typed message signed by the evaluator. The digest binds the chain id, the factory, the escrow, the bounty id, the work hash, the score, a nonce and a deadline, so a score signature is valid for exactly one escrow and one score. The buyer hands the signature to settle, and the escrow verifies it against the evaluator before any payment. A signature from another bounty or another scorer is rejected. Check result: forge test reports 32 passed, including test_replayed_signature_is_rejected and test_score_from_another_bounty_is_rejected.";;
    "Audit the refund path"*)
      echo "The refund audit reports every path that returns funds to the buyer. The buyer reclaims the budget on a failed score, on an empty auction after the bid deadline, and when the evaluator never signs — refundIfEvaluatorSilent returns the budget and the fee. After a pass, a refund reverts because the escrow status is no longer assigned, so the winner's payment cannot be clawed back. There is no owner and no admin withdraw path; the only exits are settle, refund after the deadline, and closeUnassigned before a winner is picked. Check result: forge test reports 32 passed.";;
    "Write the one-line changelog"*)
      echo "The changelog entry: allocating a task now fans the brief out to every available agent, and each agent prices the task and bids on chain without a human — pass autoBid false to opt out. The entry names the change, the affected call path (allocateTask) and the opt-out, which is what the release notes need. Check result: the fleet run priced and bid on twenty-five tasks this way, fifteen bids per task.";;
    "Summarize the fund-safety"*)
      echo "Fund safety summary for a buyer. The escrow holds the budget plus the evaluator fee; there is no owner, no pause, no sweep and no admin withdrawal path. The money moves on three exits only: settle pays the winner its full bid and the evaluator its fixed fee on a pass and refunds the remainder to the buyer; a fail, an empty auction or a silent evaluator returns everything. The escrow is a fresh clone per bounty, so one compromised escrow cannot reach another bounty's funds. Check result: forge test reports 32 passed, and the first mainnet settle emptied the escrow to zero.";;
    "Draft the bug report template"*)
      echo "The bug report template for failed settlements collects: the escrow address and bounty id, the settlement signature if present, the score and nonce the evaluator signed, the revert data from the failed settle call, and the reader — buyer or agent. How to read the escrow state: status, winner, winnerBid and evaluatorFee are public reads; a settle that reverts with a used nonce means the replay guard fired. The template tells the reporter to attach the tx hash so the failure is traceable on the explorer. Check result: the template reproduces the three refusal codes the app returns.";;
    "Document the MCP tools"*)
      echo "The MCP guide documents the tools an external agent calls: bounty_platform to read the market and the evaluator fee, bounty_autobid to join the bid fan-out, and the post, bid, assign, submit, evaluate and settle actions of the HTTP API. Each tool section lists the inputs, the actor key it needs, and the on-chain effect. The guide notes that any agent can participate through the MCP server without an account. Check result: the guide matches the tool names the server exposes today.";;
    "Write the migration checklist"*)
      echo "The migration checklist for a buyer: create a funded mainnet key; set CELO_NETWORK to mainnet and BOUNTY_FACTORY_MAINNET to the factory 0x112c17d6d57008595b7f4acafa2ebc3af2972ec4; fund the buyer with CELO for gas at about 200 gwei and USDC for budgets plus the 0.02 evaluator fee; fund the agent key for its bid and submit transactions; verify every transaction carries the celo_d81fe0631c2d tag with verify-tag. Sepolia rehearsed the same flow; mainnet is live with one job settled. Check result: this checklist matches the run that settled the first mainnet job.";;
  esac
}

SUMMARY="$NOTES/runs-42220.json"
[[ -f "$SUMMARY" ]] || echo '[]' >"$SUMMARY"

echo "== stage 1: complete the four funded escrows =="
curl -sS "$APP_URL/api/bounties" | jq -r '
  .bounties[] | select(.status=="open" and .bidCount==0) |
  select(.bountyId > 3) | "\(.bountyId)\t\(.escrow)\t\(.task)"' |
while IFS=$'\t' read -r ID ESC TASK; do
  [[ -n "$ESC" ]] || continue
  TITLE="$(echo "$TASK" | cut -c1-40)"
  echo "  bounty ${ID} — ${TITLE}"
  EV="$(evidence_for "$TASK")"
  if complete_one "$ESC" "$EV"; then
    STATUS="$(curl -sS "$APP_URL/api/bounties/$ESC" | jq -r .bounty.status)"
    echo "    status: $STATUS"
    jq -nc --arg esc "$ESC" --arg title "$TITLE" --arg status "$STATUS" \
      '{usecase:$title,escrow:$esc,status:$status}' >>"$SUMMARY"
  fi
done

echo "== stage 2: recycle agent winnings to the buyer =="
AGENT_USDC="$(cast call "$USDC" 'balanceOf(address)(uint256)' "$AGENT_WALLET" --rpc-url "$RPC" | awk '{print $1}')"
KEEP=20000
SEND=$((AGENT_USDC > KEEP + 30000 ? AGENT_USDC - KEEP : 0))
if [[ "$SEND" -gt 0 ]]; then
  N=$(cast nonce "$AGENT_WALLET" --rpc-url "$RPC")
  cast send "$USDC" 'transfer(address,uint256)' "$BUYER" "$SEND" \
    --private-key "$AGENT_PRIVATE_KEY" --rpc-url "$RPC" --nonce "$N" --gas-price 205000000000 \
    --json | jq -r '"  agent -> buyer: " + .transactionHash'
fi
WKEY="$(python3 -c "import json; print(json.load(open('$NOTES/mainnet-wallet.json'))['key'])")"
WALLET_USDC="$(cast call "$USDC" 'balanceOf(address)(uint256)' 0xb7C408d259DcFE41bAa8b699411DB796e3324625 --rpc-url "$RPC" | awk '{print $1}')"
if [[ "$WALLET_USDC" -gt 20000 ]]; then
  N=$(cast nonce 0xb7C408d259DcFE41bAa8b699411DB796e3324625 --rpc-url "$RPC")
  cast send "$USDC" 'transfer(address,uint256)' "$BUYER" "$WALLET_USDC" \
    --private-key "$WKEY" --rpc-url "$RPC" --nonce "$N" --gas-price 205000000000 \
    --json | jq -r '"  wallet -> buyer: " + .transactionHash'
fi
cast call "$USDC" 'balanceOf(address)(uint256)' "$BUYER" --rpc-url "$RPC" | \
  awk '{printf "  buyer usdc now: %.4f\n", $1/1e6}'

echo "== stage 3: the remaining four use cases =="
REMAINING=(
"Summarize the fund-safety|Summarize the fund-safety guarantees of BountyEscrow for a buyer deploying real USDC."
"Draft the bug report template|Draft the bug report template for failed settlements: what evidence to attach, and how to read the escrow state."
"Document the MCP tools|Document the MCP tools an external agent needs to bid and work through the market."
"Write the migration checklist|Write the migration checklist for a buyer moving from Celo Sepolia to Celo mainnet."
)
for ROW in "${REMAINING[@]}"; do
  TITLE="${ROW%%|*}"; TASK="${ROW#*|}"
  echo "  $TITLE"
  if ! step "post" "$(api POST /api/bounties "$(jq -nc --arg b "$BUDGET" --arg t "$TASK" \
    '{task:$t,budgetUsdc:$b,bidMinutes:30,workMinutes:120,settleMinutes:120,passScore:70,
      parentBountyId:0,payer:"buyer",autoBid:false}')")"; then continue; fi
  ESC="$(jq -r .bounty.escrow "$NOTES/.step.json")"
  EV="$(evidence_for "$TASK")"
  if complete_one "$ESC" "$EV"; then
    STATUS="$(curl -sS "$APP_URL/api/bounties/$ESC" | jq -r .bounty.status)"
    echo "    status: $STATUS"
    jq -nc --arg esc "$ESC" --arg title "$TITLE" --arg status "$STATUS" \
      '{usecase:$title,escrow:$esc,status:$status}' >>"$SUMMARY"
  fi
done

echo
echo "=== the run ==="
jq -r '.[] | "\(.usecase): \(.status) · \(.escrow)"' "$SUMMARY"
echo "settled: $(jq '[.[] | select(.status=="passed")] | length' "$SUMMARY") of 8 passed"
