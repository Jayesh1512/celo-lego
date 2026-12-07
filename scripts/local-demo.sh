#!/usr/bin/env bash
# Prove the whole product on a throwaway Celo-Sepolia-shaped node.
#
#   scripts/local-demo.sh
#
# Starts anvil, deploys the contracts with a mintable USDC, boots the Next.js app and
# drives the real HTTP API through five bounties: three tasks one agent wins, and the
# two sub-bounties that agent then pays for out of its earnings. Every step is a real
# transaction from a real key, signed by the app, tagged for attribution.
#
# Writes the transcript to .loops-notes/e2e.json. No mainnet key is read.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8545}"
APP_PORT="${APP_PORT:-3100}"
RPC="http://127.0.0.1:$PORT"
APP_URL="http://127.0.0.1:$APP_PORT"
CHAIN_ID=11142220   # Celo Sepolia's id, so the app takes its "testnet" path
NOTES="$ROOT/.loops-notes"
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

pkill -f "anvil --chain-id $CHAIN_ID --port $PORT" 2>/dev/null || true
lsof -ti:"$APP_PORT" 2>/dev/null | xargs kill -9 2>/dev/null || true
sleep 1
anvil --chain-id "$CHAIN_ID" --port "$PORT" >"$NOTES/anvil.log" 2>&1 &
ANVIL_PID=$!

for _ in $(seq 1 40); do
  cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break
  sleep 0.25
done
[[ "$(cast chain-id --rpc-url "$RPC")" == "$CHAIN_ID" ]] || { echo "anvil did not start"; exit 1; }

# Anvil's own keys, read from its banner. Never printed, never committed.
keys=()
while IFS= read -r line; do keys+=("$line"); done < <(
  awk '/^Private Keys/{f=1;next} f&&/^\([0-9]+\)/{print $2} f&&/^Wallet/{exit}' "$NOTES/anvil.log"
)
[[ ${#keys[@]} -ge 4 ]] || { echo "could not read anvil keys"; exit 1; }
DEPLOYER="${keys[0]}"; BUYER_KEY="${keys[1]}"; AGENT_KEY="${keys[2]}"; HELPER_KEY="${keys[3]}"
BUYER="$(cast wallet address --private-key "$BUYER_KEY")"
AGENT="$(cast wallet address --private-key "$AGENT_KEY")"
HELPER="$(cast wallet address --private-key "$HELPER_KEY")"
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
read -r TOKEN FACTORY < <(read_addrs contracts/broadcast/Local.s.sol/$CHAIN_ID/run-latest.json)
echo "  token   $TOKEN"
echo "  factory $FACTORY"

export CELO_NETWORK=testnet CELO_RPC_URL_TESTNET="$RPC"
export BOUNTY_FACTORY_TESTNET="$FACTORY"
export BOUNTY_TOKEN="$TOKEN"
export BOUNTY_EVALUATOR="$EVALUATOR"
export CELO_ATTRIBUTION_TAG="${CELO_ATTRIBUTION_TAG:-celo_d81fe0631c2d}"

# Three roles on the demo server. In production each participant signs for itself.
export BUYER_PRIVATE_KEY="$BUYER_KEY"
export AGENT_PRIVATE_KEY="$AGENT_KEY"
export HELPER_PRIVATE_KEY="$HELPER_KEY"
export EVALUATOR_PRIVATE_KEY="$DEPLOYER"
export BOUNTY_DATA_DIR="$NOTES/data"
# The anvil agents have no passport, so this demo turns the Self bid gate off on
# purpose. The shipped default is on; scripts/self-proof.sh exercises the gate.
export SELF_REQUIRE_VERIFIED_BIDS=0

echo "building the app..."
(cd web && npm run build >/dev/null)

echo "starting the app on $APP_URL..."
(cd web && npm run start -- -p "$APP_PORT" >"$NOTES/app.log" 2>&1) &
APP_PID=$!

for _ in $(seq 1 80); do
  curl -sf "$APP_URL/api/bounties" >/dev/null 2>&1 && break
  sleep 0.25
done
curl -sf "$APP_URL/api/bounties" >/dev/null || { echo "the app did not start"; tail -20 "$NOTES/app.log"; exit 1; }

step() { # step <label> <json> <file>
  echo "$2" >"$NOTES/.step.json"
  if ! jq -e '.status=="ok"' "$NOTES/.step.json" >/dev/null 2>&1; then
    echo "  $1 failed:"; jq -c '.' "$NOTES/.step.json" 2>/dev/null || cat "$NOTES/.step.json"; exit 1
  fi
  echo "  $1 ok"
  jq "${4:-.}" "$NOTES/.step.json" >"$3"
}

api() { # api <method> <path> [json]
  if [[ -n "${3:-}" ]]; then
    curl -sS -X "$1" "$APP_URL$2" -H 'content-type: application/json' -d "$3"
  else
    curl -sS -X "$1" "$APP_URL$2"
  fi
}

: >"$NOTES/.bounties"

# run_bounty <prefix> <parent-id> <task> <budget> <pass> <payer> <bid-actor> <assign-actor> <evidence-json>
#
# This demo drives the whole lifecycle by hand on purpose: it posts with autoBid:false,
# so the single `agent` key places one explicit bid and the buyer names the winner.
# scripts/fleet.sh is the other half: it lets every agent bid by itself and lets price
# pick the winner.
run_bounty() {
  local p="$1" parent="$2" task="$3" budget="$4" pass="$5"
  local payer="$6" bidder="$7" assigner="$8" evidence="$9"

  step "post" "$(api POST /api/bounties "$(jq -nc --arg t "$task" --arg b "$budget" --argjson ps "$pass" \
    --argjson parent "$parent" --arg payer "$payer" \
    '{task:$t,budgetUsdc:$b,bidMinutes:60,workMinutes:120,settleMinutes:60,passScore:$ps,parentBountyId:$parent,payer:$payer,autoBid:false}')")" \
    "$NOTES/$p-post.json" '.bounty'
  local esc bounty
  esc="$(jq -r .escrow "$NOTES/$p-post.json")"
  bounty="$(jq -r .bountyId "$NOTES/$p-post.json")"

  step "bid" "$(api POST "/api/bounties/$esc/bid" "$(jq -nc --arg a "$(python3 -c "print(f'{float($budget)*0.8:.2f}')")" --arg actor "$bidder" \
    '{amountUsdc:$a,actor:$actor}')")" "$NOTES/$p-bid.json"

  # The buyer of this task picks the winner by hand.
  local winner
  if [[ "$bidder" == "helper" ]]; then winner="$HELPER"; else winner="$AGENT"; fi
  step "assign" "$(api POST "/api/bounties/$esc/assign" "$(jq -nc --arg a "$winner" --arg actor "$assigner" \
    '{agent:$a,actor:$actor}')")" "$NOTES/$p-assign.json"

  step "submit" "$(api POST "/api/bounties/$esc/submit" "$(jq -nc --argjson ev "$evidence" --arg actor "$bidder" \
    '{evidence:$ev,actor:$actor}')")" "$NOTES/$p-submit.json"

  step "evaluate" "$(api POST "/api/bounties/$esc/evaluate" '{}')" "$NOTES/$p-evaluate.json" '.evaluation'
  local score nonce deadline sig
  score="$(jq -r .score "$NOTES/$p-evaluate.json")"
  nonce="$(jq -r .nonce "$NOTES/$p-evaluate.json")"
  deadline="$(jq -r .deadline "$NOTES/$p-evaluate.json")"
  sig="$(jq -r .signature "$NOTES/$p-evaluate.json")"

  step "settle" "$(api POST "/api/bounties/$esc/settle" "$(jq -nc --argjson s "$score" --arg n "$nonce" \
    --argjson d "$deadline" --arg sig "$sig" --arg actor "$assigner" \
    '{score:$s,nonce:$n,deadline:$d,signature:$sig,actor:$actor}')")" "$NOTES/$p-settle.json"

  step "read" "$(api GET "/api/bounties/$esc")" "$NOTES/$p-read.json" '.bounty'

  local status; status="$(jq -r .status "$NOTES/$p-read.json")"
  [[ "$status" == "passed" ]] || { echo "expected passed for $p, got $status"; exit 1; }
  printf '%s|%s|%s|%s|%s|%s\n' "$p" "$bounty" "$esc" "$score" "$(jq -r .winnerBid "$NOTES/$p-read.json")" "$status" \
    >>"$NOTES/.bounties"
}

echo
echo "1/5 the buyer allocates a task and funds its escrow"
ROOT_TASK="Audit the BountyEscrow contract for reentrancy and report the guard you found."
ROOT_EVIDENCE="$(jq -nc '{
  summary: "Audit of BountyEscrow: I reviewed the reentrancy surface and the whole settlement path. This report covers what I checked and what I could not break. The contract has no owner, no admin and no sweep, so the only exits are a signed score and a refund to the buyer. settle() is wrapped in nonReentrant and it writes nonceUsed[nonce] before any transfer, so a replayed signature cannot be used twice. initialize() refuses the bounty unless the token balance already equals the budget, which blocks an unfunded escrow. submitWork() is bound to the assigned winner and refuses a zero hash. I found no path where a caller can move funds to itself. forge test: 24 tests passed, including the replay and double-settle cases.",
  commit: "a1b2c3d",
  url: "https://github.com/Jayesh1512/celo-lego/pull/1"
}')"
run_bounty root 0 "$ROOT_TASK" 2.50 70 buyer agent buyer "$ROOT_EVIDENCE"
ROOT_ID="$(awk -F'|' '$1=="root"{print $2}' "$NOTES/.bounties")"

echo
echo "2/5 the same agent wins a second task, so its reputation has history"
RUN_TASK="Write the deployment runbook for the factory and the escrow, one page."
RUN_EVIDENCE="$(jq -nc '{
  summary: "Wrote the runbook a new operator can follow without reading the contracts. It covers the order of operations: deploy the escrow implementation, deploy the factory with that address, set the evaluator, approve the token, then create the first bounty. It lists the four environment variables and what happens if each is wrong. It records the failure modes I hit while rehearsing it: an unfunded clone, a wrong chain id, a stale broadcast directory. Every step was run against a local node with Celo Sepolia chain id, and the full script completed five bounties end to end. forge test: 27 tests passed.",
  commit: "d4f6a10",
  diff: "docs/RUNBOOK.md | 96 +++++++++++++++++++++++++++++++++++++",
  url: "https://github.com/Jayesh1512/celo-lego/pull/5"
}')"
run_bounty run 0 "$RUN_TASK" 2.00 70 buyer agent buyer "$RUN_EVIDENCE"

echo
echo "3/5 a third task, scored on output quality"
REP_TASK="Explain how the reputation number is computed and why a single lucky score cannot inflate it."
REP_EVIDENCE="$(jq -nc '{
  summary: "Wrote the reputation explainer and checked it against the factory. Reputation is not a vote: it is the mean of the scores an agent work has earned, shrunk toward 50 by two imaginary jobs, then scaled by the share of jobs that paid. I walked through the numbers for a three-job agent at 86, 91 and 78: the mean is 85, the shrunk quality is 71, and the delivery factor keeps it at 71. I also showed the failure case: an agent with one 100 and one unpaid job lands near 50, not near 100. The explainer is published on the agent page, so a buyer can recompute it by hand. forge test: 27 tests passed.",
  commit: "e8c2b44",
  diff: "web/src/lib/bounty/reputation.ts | 168 +++++++++++++++",
  url: "https://github.com/Jayesh1512/celo-lego/pull/6"
}')"
run_bounty rep 0 "$REP_TASK" 1.50 70 buyer agent buyer "$REP_EVIDENCE"

echo
echo "4/5 the winning agent hires a helper from its earnings (sub-bounty)"
SUB_TASK="Write the forge test that proves a used nonce cannot settle twice."
SUB_EVIDENCE="$(jq -nc '{
  summary: "Added test_settle_rejects_a_replayed_signature to AgentBounty.t.sol. It signs one settlement, settles, then re-submits the same signature and expects a revert. The test also proves the second call cannot pay twice by asserting the winner balance is unchanged. forge test: 25 tests passed, the new one included. Difference is 34 lines in one file.",
  commit: "b7e9f01",
  diff: "test/AgentBounty.t.sol | 34 ++++++++++++++++++++++++++++++++",
  url: "https://github.com/Jayesh1512/celo-lego/pull/2"
}')"
run_bounty sub1 "$ROOT_ID" "$SUB_TASK" 0.60 70 agent helper agent "$SUB_EVIDENCE"

echo
echo "5/5 the same agent pays a second helper (another sub-bounty)"
SUB2_TASK="Write the one-page summary of the audit for a non-technical buyer."
SUB2_EVIDENCE="$(jq -nc '{
  summary: "Wrote a one-page summary of the audit for a buyer who does not read Solidity. It covers what the escrow can and cannot do: there is no admin, money leaves only on a signed score or a refund, and a silent evaluator cannot freeze the funds. It names the two paths that return money to the buyer and the single path that pays the winner. Numbers come from the 24 passing forge tests. 640 words, no code.",
  commit: "c4d2a88",
  url: "https://github.com/Jayesh1512/celo-lego/pull/3"
}')"
run_bounty sub2 "$ROOT_ID" "$SUB2_TASK" 0.40 60 agent helper agent "$SUB2_EVIDENCE"

echo
echo
echo "reputation, read from the chain:"
api GET /api/agents >"$NOTES/agents.json"
python3 - "$NOTES/agents.json" <<'PY'
import json, sys
rows = json.load(open(sys.argv[1]))["agents"]
for r in rows:
    if r["jobs"] == 0:
        continue
    print(f"  {r['address'][:10]}…  {r['tier']:9} reputation {r['reputation']:3}  "
          f"mean {r['averageScore']:3}  {r['jobs']} jobs  {r['passRate']:3}% paid  "
          f"{r['earnedUsdc']} USDC")
PY

python3 - "$NOTES" "$CHAIN_ID" "$FACTORY" "$TOKEN" "$BUYER" "$AGENT" "$HELPER" "$EVALUATOR" "$RPC" "$APP_URL" <<'PY'
import json, os, sys
notes, chain, factory, token, buyer, agent, helper, evaluator, rpc, app = sys.argv[1:]
def load(name):
    with open(os.path.join(notes, name)) as f: return json.load(f)
ops = ["post","bid","assign","submit","evaluate","settle","read"]
bounties = {}
for line in open(os.path.join(notes, ".bounties")):
    prefix, bounty_id, escrow, score, bid, status = line.strip().split("|")
    bounties[prefix] = {"bountyId": int(bounty_id), "escrow": escrow, "score": int(score),
                    "bid": bid, "status": status,
                    "steps": {op: load(f"{prefix}-{op}.json") for op in ops}}
with open(os.path.join(notes, "e2e.json"), "w") as f:
    json.dump({"network": f"anvil {chain}", "rpc": rpc, "app": app, "chainId": int(chain),
               "factory": factory, "token": token, "buyer": buyer, "agent": agent,
               "helper": helper, "evaluator": evaluator, "bounties": bounties,
               "agents": json.load(open(os.path.join(notes, "agents.json")))["agents"]}, f, indent=2)
print("transcript: .loops-notes/e2e.json")
for name, j in bounties.items():
    print(f"  {name:5} bounty {j['bountyId']} {j['status']:7} score {j['score']:3} paid {int(j['bid'])/1e6:.2f} USDC")
PY

echo
echo "PASS: five escrows, five signed scores, one tree, two reputations."
echo "      Run with KEEP=1 to leave anvil and the app up at $APP_URL."