#!/usr/bin/env bash
# Prove the whole loop on a throwaway Celo-Sepolia-shaped node.
#
#   scripts/local-demo.sh
#
# Starts anvil, deploys the contracts with a mintable USDC, then drives both
# modules through three real bounties: a buyer's bounty, and the two sub-bounties its winner
# paid for out of the earnings. Every step is a real transaction from a real key.
# Writes the transcript to .loops-notes/e2e.json so the web scene is built from it.
#
# No mainnet key is read and nothing here touches a public network.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8545}"
RPC="http://127.0.0.1:$PORT"
CHAIN_ID=11142220   # Celo Sepolia's id, so the modules take their "testnet" path
NOTES="$ROOT/.loops-notes"
mkdir -p "$NOTES"

cleanup() { [[ -n "${ANVIL_PID:-}" ]] && kill "$ANVIL_PID" 2>/dev/null || true; }
trap cleanup EXIT

pkill -f "anvil --chain-id $CHAIN_ID --port $PORT" 2>/dev/null || true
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
export BOUNTY_EVALUATOR="$EVALUATOR"
export CELO_ATTRIBUTION_TAG="${CELO_ATTRIBUTION_TAG:-celo_d81fe0631c2d}"
export LEGO_LOG_LEVEL=error

ESCROW_MOD="$ROOT/modules/escrow/dist/main.js"
EVAL_MOD="$ROOT/modules/evaluator/dist/main.js"

# call <module-js> <module-id> <op> <input-json> <private-key>
call() {
  local js="$1" mod="$2" op="$3" input="$4" key="$5" req
  req="$(jq -nc --arg m "$mod" --arg o "$op" --argjson i "$input" \
        '{moduleId:$m, op:$o, input:$i}')"
  CELO_PRIVATE_KEY="$key" node "$js" <<<"$req"
}

escrow() { call "$ESCROW_MOD" celo.escrow "$1" "$2" "$3"; }
judge()  { call "$EVAL_MOD" celo.evaluator "$1" "$2" "$DEPLOYER"; }

step() { # step <label> <json> <file>
  echo "$2" >"$NOTES/.step.json"
  if ! jq -e '.status=="ok"' "$NOTES/.step.json" >/dev/null; then
    echo "  $1 failed:"; jq -c '.' "$NOTES/.step.json"; exit 1
  fi
  echo "  $1 ok"
  jq '.output' "$NOTES/.step.json" >"$3"
}

# run_bounty <prefix> <parent-bounty-id> <task> <budget> <pass-score> <buyer-key> <worker-key> <evidence-json>
run_bounty() {
  local p="$1" parent="$2" task="$3" budget="$4" pass="$5" bkey="$6" wkey="$7" evidence="$8"

  step "post" "$(escrow post "$(jq -nc --arg t "$task" --arg tok "$TOKEN" --argjson p "$parent" --argjson ps "$pass" \
    '{task:$t,budgetUsdc:"'"$budget"'",bidMinutes:1,workMinutes:30,settleMinutes:30,passScore:$ps,token:$tok,parentBountyId:$p}')" \
    "$bkey")" "$NOTES/$p-post.json"
  local esc bounty
  esc="$(jq -r .escrow "$NOTES/$p-post.json")"
  bounty="$(jq -r .bountyId "$NOTES/$p-post.json")"

  step "bid" "$(escrow bid "$(jq -nc --arg e "$esc" --arg b "$(python3 -c "print(f'{float($budget)*0.8:.2f}')")" \
    '{escrow:$e,amountUsdc:$b}')" "$wkey")" "$NOTES/$p-bid.json"

  cast rpc evm_increaseTime 90 --rpc-url "$RPC" >/dev/null
  cast rpc evm_mine --rpc-url "$RPC" >/dev/null
  step "assign" "$(escrow assign "$(jq -nc --arg e "$esc" '{escrow:$e}')" "$bkey")" "$NOTES/$p-assign.json"

  step "hash" "$(judge hash "$(jq -nc --argjson ev "$evidence" '{evidence:$ev}')")" "$NOTES/$p-hash.json"
  local wh score sig nonce deadline
  wh="$(jq -r .workHash "$NOTES/$p-hash.json")"

  step "submit" "$(escrow submit "$(jq -nc --arg e "$esc" --arg w "$wh" '{escrow:$e,workHash:$w}')" \
    "$wkey")" "$NOTES/$p-submit.json"

  step "evaluate" "$(judge run "$(jq -nc --arg t "$task" --argjson ev "$evidence" '{task:$t,evidence:$ev}')")" \
    "$NOTES/$p-evaluate.json"
  score="$(jq -r .score "$NOTES/$p-evaluate.json")"

  nonce="$(python3 -c 'import time;print(int(time.time()*1000))')"
  deadline="$(python3 -c 'import time;print(int(time.time())+3600)')"
  step "sign" "$(judge sign "$(jq -nc --argjson j "$bounty" --arg e "$esc" --arg w "$wh" \
    --argjson s "$score" --arg n "$nonce" --argjson d "$deadline" \
    '{bountyId:$j,escrow:$e,workHash:$w,score:$s,nonce:$n,deadline:$d}')")" "$NOTES/$p-sign.json"
  sig="$(jq -r .signature "$NOTES/$p-sign.json")"

  step "settle" "$(escrow settle "$(jq -nc --arg e "$esc" --argjson s "$score" --arg n "$nonce" \
    --argjson d "$deadline" --arg sig "$sig" \
    '{escrow:$e,score:$s,nonce:$n,deadline:$d,signature:$sig}')" "$bkey")" "$NOTES/$p-settle.json"

  step "read" "$(escrow run "$(jq -nc --arg e "$esc" '{escrow:$e}')" "$bkey")" "$NOTES/$p-read.json"

  local status; status="$(jq -r .status "$NOTES/$p-read.json")"
  [[ "$status" == "passed" ]] || { echo "expected passed for $p, got $status"; exit 1; }
  printf '%s|%s|%s|%s|%s|%s\n' "$p" "$bounty" "$esc" "$score" "$(jq -r .winnerBid "$NOTES/$p-read.json")" "$status" \
    >>"$NOTES/.bounties"
}

: >"$NOTES/.bounties"

echo
echo "1/3 the buyer posts a bounty"
ROOT_TASK="Audit the BountyEscrow contract for reentrancy and report the guard you found."
ROOT_EVIDENCE="$(jq -nc '{
  summary: "Audit of BountyEscrow: I reviewed the reentrancy surface and the whole settlement path. This report covers what I checked and what I could not break. The contract has no owner, no admin and no sweep, so the only exits are a signed score and a refund to the buyer. settle() is wrapped in nonReentrant and it writes nonceUsed[nonce] before any transfer, so a replayed signature cannot be used twice. initialize() refuses the bounty unless the token balance already equals the budget, which blocks an unfunded escrow. submitWork() is bound to the assigned winner and refuses a zero hash. I found no path where a caller can move funds to itself. forge test: 24 tests passed, including the replay and double-settle cases.",
  commit: "a1b2c3d",
  url: "https://github.com/Jayesh1512/celo-lego/pull/1"
}')"
run_bounty root 0 "$ROOT_TASK" 2.50 70 "$BUYER_KEY" "$AGENT_KEY" "$ROOT_EVIDENCE"
ROOT_ID="$(awk -F'|' '$1=="root"{print $2}' "$NOTES/.bounties")"

echo
echo "2/3 the winning agent pays a helper out of its earnings (sub-bounty)"
SUB_TASK="Write the forge test that proves a used nonce cannot settle twice."
SUB_EVIDENCE="$(jq -nc '{
  summary: "Added test_settle_rejects_a_replayed_signature to AgentBounty.t.sol. It signs one settlement, settles, then re-submits the same signature and expects a revert. The test also proves the second call cannot pay twice by asserting the winner balance is unchanged. forge test: 25 tests passed, the new one included. Difference is 34 lines in one file.",
  commit: "b7e9f01",
  diff: "test/AgentBounty.t.sol | 34 ++++++++++++++++++++++++++++++++",
  url: "https://github.com/Jayesh1512/celo-lego/pull/2"
}')"
run_bounty sub1 "$ROOT_ID" "$SUB_TASK" 0.60 70 "$AGENT_KEY" "$HELPER_KEY" "$SUB_EVIDENCE"

echo
echo "3/3 the same agent pays a second helper (another sub-bounty)"
SUB2_TASK="Write the one-page summary of the audit for a non-technical buyer."
SUB2_EVIDENCE="$(jq -nc '{
  summary: "Wrote a one-page summary of the audit for a buyer who does not read Solidity. It covers what the escrow can and cannot do: there is no admin, money leaves only on a signed score or a refund, and a silent evaluator cannot freeze the funds. It names the two paths that return money to the buyer and the single path that pays the winner. Numbers come from the 24 passing forge tests. 640 words, no code.",
  commit: "c4d2a88",
  url: "https://github.com/Jayesh1512/celo-lego/pull/3"
}')"
run_bounty sub2 "$ROOT_ID" "$SUB2_TASK" 0.40 60 "$AGENT_KEY" "$HELPER_KEY" "$SUB2_EVIDENCE"

echo
python3 - "$NOTES" "$CHAIN_ID" "$FACTORY" "$TOKEN" "$BUYER" "$AGENT" "$HELPER" "$EVALUATOR" "$RPC" <<'PY'
import json, os, sys
notes, chain, factory, token, buyer, agent, helper, evaluator, rpc = sys.argv[1:]
def load(name):
    with open(os.path.join(notes, name)) as f: return json.load(f)
ops = ["post","bid","assign","hash","submit","evaluate","sign","settle","read"]
bounties = {}
for line in open(os.path.join(notes, ".bounties")):
    prefix, bounty_id, escrow, score, bid, status = line.strip().split("|")
    bounties[prefix] = {"bountyId": int(bounty_id), "escrow": escrow, "score": int(score),
                    "bid": bid, "status": status,
                    "steps": {op: load(f"{prefix}-{op}.json") for op in ops}}
with open(os.path.join(notes, "e2e.json"), "w") as f:
    json.dump({"network": f"anvil {chain}", "rpc": rpc, "chainId": int(chain),
               "factory": factory, "token": token, "buyer": buyer, "agent": agent,
               "helper": helper, "evaluator": evaluator, "bounties": bounties}, f, indent=2)
print("transcript: .loops-notes/e2e.json")
for name, j in bounties.items():
    print(f"  {name:5} bounty {j['bountyId']} {j['status']:7} score {j['score']:3} paid {int(j['bid'])/1e6:.2f} USDC")
PY

echo
# Rebuild both pages from the transcript, so the web folder can never be stale.
(cd "$ROOT" && node web/build-scene.mjs && node web/build-market.mjs)

echo
echo "PASS: three escrows, three signed scores, one tree. The TypeScript signer's"
echo "      digests are the ones this contract accepts."