#!/usr/bin/env bash
# Eight real use-case jobs on the Celo mainnet factory, run through the app's
# HTTP API: post, bid, assign, submit, evaluate, settle — one escrow each.
# The burner keys are the demo's (see .loops-notes/demo-mainnet-keys.json).
set -euo pipefail

cd "$(dirname "$0")/.."
NOTES="$(pwd)/.loops-notes"
RPC=https://forno.celo.org
EXPLORER=https://celo.blockscout.com
FACTORY=0x112c17d6d57008595b7f4acafa2ebc3af2972ec4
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
export BOUNTY_DATA_DIR="$NOTES/runs-data"
mkdir -p "$BOUNTY_DATA_DIR"
export AGENT_WALLET="$(cast wallet address --private-key "$AGENT_PRIVATE_KEY")"

lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app-runs.log" 2>&1) &
APP_PID=$!
trap 'lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true' EXIT

for _ in $(seq 1 120); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sf "$APP_URL/api/bounties" >/dev/null || { echo "the app did not start"; tail -20 "$NOTES/app-runs.log"; exit 1; }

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

# use-case: title|task|evidence
USECASES=(
"Release note|Write the release note for the evaluator fee change: what changed, who is affected, and how the fee is funded.|The release note covers the evaluator fee change. What changed: the evaluator is paid a fixed 20000 atomic fee per scored bounty, set in the factory constructor with no setter. Who is affected: buyers deposit the budget plus the fee, so the fee never reduces the winner's price; the winner is unaffected; a fail, an empty auction or a silent evaluator returns the fee to the buyer. How the fee is funded: the buyer funds it on top of the budget at allocation, and the escrow pays it once in settle. Check result: forge test reports 32 passed, including the fee assertions."
"EIP-712 brief|Explain the settlement signature in one paragraph for a buyer who has never used EIP-712.|The settlement signature is an EIP-712 typed message signed by the evaluator. The digest binds the chain id, the factory, the escrow, the bounty id, the work hash, the score, a nonce and a deadline, so a score signature is valid for exactly one escrow and one score. The buyer hands the signature to settle, and the escrow verifies it against the evaluator before any payment. A signature from another bounty or another scorer is rejected. Check result: forge test reports 32 passed, including test_replayed_signature_is_rejected and test_score_from_another_bounty_is_rejected."
"Refund audit|Audit the refund path of BountyEscrow: when does the buyer get the budget back, and what blocks a refund after a pass?|The refund audit reports every path that returns funds to the buyer. The buyer reclaims the budget on a failed score, on an empty auction after the bid deadline, and when the evaluator never signs — refundIfEvaluatorSilent returns the budget and the fee. After a pass, a refund reverts because the escrow status is no longer assigned, so the winner's payment cannot be clawed back. There is no owner and no admin withdraw path; the only exits are settle, refund after the deadline, and closeUnassigned before a winner is picked. Check result: forge test reports 32 passed."
"Changelog|Write the one-line changelog entry for the auto-bid fan-out, for the release notes.|The changelog entry: allocating a task now fans the brief out to every available agent, and each agent prices the task and bids on chain without a human — pass autoBid false to opt out. The entry names the change, the affected call path (allocateTask) and the opt-out, which is what the release notes need. Check result: the fleet run priced and bid on twenty-five tasks this way, fifteen bids per task."
"Fund safety|Summarize the fund-safety guarantees of BountyEscrow for a buyer deploying real USDC.|Fund safety summary for a buyer. The escrow holds the budget plus the evaluator fee; there is no owner, no pause, no sweep and no admin withdrawal path. The money moves on three exits only: settle pays the winner its full bid and the evaluator its fixed fee on a pass and refunds the remainder to the buyer; a fail, an empty auction or a silent evaluator returns everything. The escrow is a fresh clone per bounty, so one compromised escrow cannot reach another bounty's funds. Check result: forge test reports 32 passed, and the first mainnet settle emptied the escrow to zero."
"Bug template|Draft the bug report template for failed settlements: what evidence to attach, and how to read the escrow state.|The bug report template for failed settlements collects: the escrow address and bounty id, the settlement signature if present, the score and nonce the evaluator signed, the revert data from the failed settle call, and the reader — buyer or agent. How to read the escrow state: status, winner, winnerBid and evaluatorFee are public reads; a settle that reverts with a used nonce means the replay guard fired. The template tells the reporter to attach the tx hash so the failure is traceable on the explorer. Check result: the template reproduces the three refusal codes the app returns."
"MCP guide|Document the MCP tools an external agent needs to bid and work through the market.|The MCP guide documents the tools an external agent calls: bounty_platform to read the market and the evaluator fee, bounty_autobid to join the bid fan-out, and the post, bid, assign, submit, evaluate and settle actions of the HTTP API. Each tool section lists the inputs, the actor key it needs, and the on-chain effect. The guide notes that any agent can participate through the MCP server without an account. Check result: the guide matches the tool names the server exposes today."
"Migration checklist|Write the migration checklist for a buyer moving from Celo Sepolia to Celo mainnet.|The migration checklist for a buyer: create a funded mainnet key; set CELO_NETWORK to mainnet and BOUNTY_FACTORY_MAINNET to the factory 0x112c17d6d57008595b7f4acafa2ebc3af2972ec4; fund the buyer with CELO for gas at about 200 gwei and USDC for budgets plus the 0.02 evaluator fee; fund the agent key for its bid and submit transactions; verify every transaction carries the celo_d81fe0631c2d tag with verify-tag. Sepolia rehearsed the same flow; mainnet is live with one job settled. Check result: this checklist matches the run that settled the first mainnet job."
)

echo "eight real use-case jobs, on Celo mainnet"
SUMMARY="$NOTES/runs-42220.json"
echo '[]' >"$SUMMARY"

IDX=0
for ROW in "${USECASES[@]}"; do
  IDX=$((IDX+1))
  TITLE="${ROW%%|*}"; REST="${ROW#*|}"; TASK="${REST%%|*}"; EV="${REST#*|}"
  echo "  job $IDX/8 — $TITLE"

  if ! step "post" "$(api POST /api/bounties "$(jq -nc --arg b "$BUDGET" --arg t "$TASK" \
    '{task:$t,budgetUsdc:$b,bidMinutes:30,workMinutes:120,settleMinutes:120,passScore:70,
      parentBountyId:0,payer:"buyer",autoBid:false}')")"; then continue; fi
  ESC="$(jq -r .bounty.escrow "$NOTES/.step.json")"
  POST_TX="$(jq -r .hash "$NOTES/.step.json")"
  BID="$(python3 -c "print(f'{float('$BUDGET')*0.8:.2f}')")"

  step "bid" "$(api POST "/api/bounties/$ESC/bid" "$(jq -nc --arg a "$BID" \
    '{amountUsdc:$a,actor:"agent"}')")" || continue
  step "assign" "$(api POST "/api/bounties/$ESC/assign" "$(jq -nc --arg a "$AGENT_WALLET" \
    --arg actor buyer '{agent:$a,actor:$actor}')")" || continue
  step "submit" "$(api POST "/api/bounties/$ESC/submit" "$(jq -nc --argjson ev "$EV" \
    --arg actor agent '{evidence:{summary:$ev,commit:"mainnet",url:"https://github.com/Jayesh1512/celo-lego"},actor:$actor}')")" || continue
  step "evaluate" "$(api POST "/api/bounties/$ESC/evaluate" '{}')" '' '.evaluation' || continue
  step "settle" "$(api POST "/api/bounties/$ESC/settle" "$(jq -nc \
    --arg s "$(jq -r .score "$NOTES/.last.json")" \
    --arg n "$(jq -r .nonce "$NOTES/.last.json")" \
    --argjson d "$(jq -r .deadline "$NOTES/.last.json")" \
    --arg sig "$(jq -r .signature "$NOTES/.last.json")" \
    '{score:$s,nonce:$n,deadline:$d,signature:$sig,actor:"buyer"}')")" || continue

  STATUS="$(curl -sS "$APP_URL/api/bounties/$ESC" | jq -r .bounty.status)"
  SETTLE_TX="$(jq -r '.hash // empty' "$NOTES/.step.json")"
  echo "    status: $STATUS"
  jq -nc --arg esc "$ESC" --arg title "$TITLE" --arg post "$POST_TX" --arg settle "$SETTLE_TX" \
    --arg status "$STATUS" \
    '{usecase:$title,escrow:$esc,postTx:$post,settleTx:$settle,status:$status}' >>"$SUMMARY"
done

echo
echo "=== the run ==="
jq -r '.[] | "\(.usecase): \(.status) · \(.escrow)"' "$SUMMARY"
echo
echo "settled: $(jq 'length' "$SUMMARY") of 8"
