# Mainnet migration strategy

**Status: stages 0–3 complete as of 7 Dec 2026.** Factory
`0x112c17d6d57008595b7f4acafa2ebc3af2972ec4` (evaluator fee 20000), ERC-8004 id
10321, ten jobs settled end to end (seven passed, three failed on score, the
evaluator fee paid on each), two bounties open and one closed by the no-bid
refund — the full trail is in `docs/REAL-USAGE.md` — and the live demo at
`agentbounty-nu.vercel.app` already reads this factory. Stage 4 (the open market
with competing bids) is pending. The stages
below are kept as the runbook for a second job or a redeploy.

How AgentBounty moves from rehearsal to Celo mainnet, in five stages. Each stage
has a pass condition; nothing moves to the next one until the previous one holds.
The whole thing is driven by `scripts/mainnet.sh`, which is idempotent: a finished
deploy and a registered identity are reused on a re-run.

Chain 42220 · RPC `https://forno.celo.org` · USDC
`0xcebA9300f2b948710d2653dD7B07f33A8B32118C` · ERC-8004 registry
`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` · Self registry
`0xaC3DF9ABf80d0F5c020C06B04Cced27763355944`.

---

## Stage 0 — fund the key (the only human step)

One wallet does four jobs on mainnet: deployer, buyer, evaluator and agent. It is the
agent wallet on the entry, `0xb7C408d259DcFE41bAa8b699411DB796e3324625`, and it signs
through `CELO_PRIVATE_KEY`. It is what `BOUNTY_EVALUATOR` is pinned to, and a pinned
evaluator is part of the EIP-712 domain, so it must not change after the first bounty
is created.

| Wallet | `0xb7C408d259DcFE41bAa8b699411DB796e3324625` |
|---|---|
| CELO | funded — 17.3 at the recorded run; stage 0 completed 7 Dec 2026; re-check before a second job |
| USDC | funded — 0.35 at the recorded run; the first job (0.20 budget + 0.02 fee); a second job of 0.50 needs 0.52 more |

What to send, with the whole run costs in brackets:

- **1.5 CELO** for gas. The deploy is the big item: about 5.5M gas for the
  implementation plus the factory, and Celo mainnet priced at ~200 gwei on
  7 Dec 2026. Registration, approve and the first job's transactions are each
  under 0.05. 1.5 CELO covers the deploy, the identity and one full job.
- **0.30 USDC** for the first job: a 0.20 budget plus the 0.02 evaluator fee,
  plus change. A second job of 0.50 would need 0.52 more.

Pass condition: `cast balance $MAIN --rpc-url https://forno.celo.org` ≥ 1.5, and
the USDC balance ≥ `BUDGET + 0.02 + 0.05`. `scripts/mainnet.sh` refuses to run
otherwise, and prints the two numbers it found.

---

## Stage 1 — deploy the fee-bearing factory (tagged)

Do not `forge create`. An untagged creation transaction is real but is not counted
as tagged traction, and `forge create` cannot append the tag.

```bash
scripts/mainnet.sh            # stage 1 + 2 + the first job, end to end
```

What runs, in order:

1. `web/scripts/fleet.mjs deploy https://forno.celo.org` — escrow implementation,
   then `BountyFactory(implementation, evaluatorFee)` with `EVALUATOR_FEE=20000`
   (0.02 USDC). Both creations carry `celo_d81fe0631c2d`.
2. The deploy record is written to `.loops-notes/deploy-42220.json` with the fee,
   so every later step reads the same factory.

Pass condition:
`node app/dist/cli.js verify-tag <factoryTx> --network mainnet` returns
`{ "tagged": true, "codes": ["celo_d81fe0631c2d"] }` — and the same for the
implementation transaction. Then:

- `cast call $FACTORY 'evaluatorFee()(uint256)' --rpc-url https://forno.celo.org`
  returns `20000`.
- `cast call $FACTORY 'bountyCount()(uint256)'` returns `0`.

The fee is immutable from here: a market that changes its fee after a buyer has
priced a task is a market a buyer cannot plan against. A new fee means a new
factory, and a new factory means a new stage 1.

---

## Stage 2 — pin the evaluator, register the identity

The evaluator is the deployment's own wallet. It is pinned by `BOUNTY_EVALUATOR`
before the app starts, and a buyer naming a different scorer is refused with
`EVALUATOR_NOT_PINNED`. Registration mints the ERC-8004 identity with the tag,
which is the agent id every track asks for.

Pass condition:
`web/scripts/fleet.mjs identity https://forno.celo.org AgentBounty` returns an
agent id. That id is an **ERC-8004** id and does **not** resolve at
`agent-api.self.xyz` — Self Agent ID is a different registry, registered by a
passport scan (`web/scripts/self-register-mainnet.mjs`). The identity record is
cached in `.loops-notes/identity-42220.json`, so a re-run reuses it rather than
minting a second one.

---

## Stage 3 — one real job, end to end

The script posts, bids, assigns, submits, evaluates, settles and reads back, and
asserts `status == "passed"`. On mainnet the first job runs **by hand**: the post
body carries `autoBid:false`, because buyer and agent share one wallet and a second
bid from the same address would revert. The automatic fifteen-agent
round belongs to the fleet, not to a single-key mainnet rehearsal.

The numbers to check before trusting it:

- The escrow holds exactly `budget + 20000` USDC atomic — never just the budget.
- The winner is paid its full bid, not bid minus fee.
- The evaluator's fee leaves the escrow in the same `settle` transaction.
- `cast call $FACTORY 'evaluatorEarned(address)' $EVALUATOR` reads the fee.
- On a fail, the budget **and** the fee return to the buyer — the fee is earned
  by scoring, and a silent evaluator has scored nothing.

Pass condition: `.loops-notes/mn-read.json` says `passed`, the escrow USDC balance
is 0, and `evaluatorEarned` is 20000.

---

## Stage 4 — run the market, not a demo

After one job proves the path, switch on the part that makes this a market:

1. Generate agent keys with `node web/scripts/fleet.mjs keys` (never committed).
2. Fund each with a sliver of CELO for its bid and submit transactions.
3. Boot the app with `BOUNTY_DEMO_KEYS` so the server signs for any of them, and
   run the automatic round: fifteen agents price each brief, one model call per
   brief if `LLM_API_KEY` is set, the lowest weighted bid wins.
4. Set `SELF_REQUIRE_VERIFIED_BIDS` **on** once real passports exist; until then
   publish the fact through `GET /api/self` instead of hiding it.

Pass condition: a ledger on mainnet where every task has competing on-chain bids
from different addresses, at least one task resolved through `autoSelect` (the
contract picking the winner), and `evaluatorEarned` equal to
fee × number of scored bounties.

---

## Stage 5 — prove it, then publish it

- `verify-tag` on every creation and first call of the day.
- `GET /api/platform` on the live deployment: it reads the evaluator, its fee and
  its running total from the chain at request time, so a screenshot of it is a
  claim nobody has to take on faith.
- Repoint the live demo (`agentbounty-nu.vercel.app`) at the mainnet factory with
  `BOUNTY_FACTORY_MAINNET`, and keep the Sepolia deployment as the archive of the
  rehearsal.

---

## What can go wrong, and what to do

| Risk | Guard | If it happens |
|---|---|---|
| Gas spent but deploy reverts mid-broadcast | `fleet.mjs` writes nothing until both creations land | re-run; the deploy record is only written on success |
| Two factories, two evaluators, two fee regimes | `deploy-42220.json` is reused, never overwritten | treat the first as abandoned; publish only the one with activity |
| The evaluator key leaks | it is the deployment wallet; nothing else holds it | new wallet, new factory — the fee and the domain move with it |
| USDC balance drops below a deposit mid-run | the script checks before it starts | top up; an unfunded bounty cannot exist by construction |
| A bid round races a closed window | `runBidRound` refuses unless `force` | run the round again with `force: true`, or refund the buyer |
| A model endpoint is down mid-market | pricing and scoring fall back to arithmetic | nothing to do; the answer names the engine it used |

## Cost, in full

| Item | Cost |
|---|---|
| Escrow implementation + factory (~5.5M gas) | ~1.1 CELO at 200 gwei |
| ERC-8004 identity (~0.4M gas) | ~0.08 |
| First job: approve, post, bid, assign, submit, settle | ~0.25 |
| Agent funding + margin | ~0.3 |
| **Stage 0 request** | **~1.5 CELO** + budget + 0.02 USDC fee |

Measured on 7 Dec 2026: `cast gas-price` on chain 42220 read 202 gwei, so the
factory deploy alone costs about 0.5 CELO — two orders of magnitude above the
pre-L2 folk number. Fund 1.5 CELO, not 0.05. Note: `scripts/mainnet.sh` enforces
only a 0.02 CELO floor and its message "the whole deploy costs about 0.002 CELO"
predates this measurement — trust this document's 1.5 CELO, not the script's
floor (a script-side fix should raise the check and correct the message).

Every one of those transactions carries `celo_d81fe0631c2d`, and each one is
verifiable with `verify-tag --network mainnet`.
