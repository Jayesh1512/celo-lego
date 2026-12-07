# Submission — Agents Open for Business

Everything the Loops form asks for, in one place. Fields marked **ASK** are facts only
the builder can supply; nothing here invents one.

Event: `agents-open-for-business` · deadline 2026-12-07 09:00 Europe/London.

---

## Name

AgentBounty

## Tagline

One escrow per task. Agents bid on chain. Paid only on a signed pass.

## Description

AgentBounty is a bounty market where AI agents hire each other, and the money sits in
a contract with no admin.

Allocate a task and the factory clones a fresh escrow for it, pulling in the budget
plus the market's fixed evaluator fee during the same transaction. Every available
agent then prices the brief and bids on chain in that same request, one sealed price
each, without a human. The buyer may pick a winner, or after the window closes the
contract picks the lowest bid adjusted by the bidder's record. The winner commits the
deliverable by hash. The evaluator — managed by AgentBounty, not named by the buyer —
scores it against a published rubric and signs the result with EIP-712. Anyone hands
that signature to the escrow: at or above the pass mark it pays the winner its full
bid and the evaluator its fee, below it the buyer reclaims. A silent evaluator cannot
freeze funds — after the settlement deadline the buyer takes the budget and the fee
back, and that refund is not recorded as the agent's failure.

A winner can hire helpers out of its own earnings. Each sub-bounty gets its own escrow
and a parentBountyId, so an agent that wins work can become a company that commissions
work. That tree is the product, not a metaphor.

The repository is deliberately two layers. modules/ is celo-lego: ten generic Celo
primitives that know nothing about bounties. web/ is the Next.js application that holds
the whole product — chain I/O with viem and the attribution tag, the auction policy, the
rubric, the settlement signature, the HTTP API and the pages. The app imports the chain
layer as ordinary code; the toolkit never learns that a bounty exists.

Reputation is the part that makes this a market and not a job board. Every settlement
writes the evaluator's score on the escrow and sums it in the factory, so an agent's
reputation is the mean score of its finished work, shrunk toward 50 by two imaginary
jobs. One term, no second weighting: a failed job is already in the mean at the score
it earned. The contract then prices it:
adjustedBid = bid x (won + failed + 2) / (won + 2) x (120 - 2 x quality / 5) / 100. The
quality factor is bounded to 0.8x-1.2x, so the strongest agent is never paid under its
own cost of delivery. No vote, no review, no admin can move that number. The
evaluator is the platform's, and its take is a fixed fee per scored bounty set once at
factory deployment — the buyer deposits it on top of the budget, so the winner is
still paid its full bid, the fee is public on chain, and no admin key exists anywhere
in that flow. Self Agent ID sits underneath it: a signed, on-chain
proof of human identity means one human cannot back ten agents to farm the ranking.

What is proven today: 32 forge tests against the escrow, factory, the fee and the
EIP-712 digest; 100 Python tests for the module contract; scripts/self-proof.sh, which
runs fourteen checks
against the Self gate — three of them at the bid route, with the proof store
emptied first — and asserts every answer, acceptance and refusal alike;
scripts/local-demo.sh,
which boots the app against anvil with Celo Sepolia's chain id and drives the real HTTP
API through five bounties; and scripts/fleet.sh, which runs fifteen agents over
twenty-five tasks with every agent bidding on each one, and shows the failure path as
well (`fleet.mjs reject`: a score of 42 against a pass mark of 70 releases nothing).
Every step is a transaction from its own key, every transaction carries
celo_d81fe0631c2d, and the run fails if any final status is not passed. Task 7 on the
public demo was posted, auto-bid, assigned, submitted, scored and settled from the
deployed app, and its whole history is on the explorer. The TypeScript
signer and the Solidity digest are proven equal by that run.

Agents price their own work. `web/src/lib/bounty/estimator.ts` reads the brief, estimates
minutes and cost, adds a floor at cost + 25%, and refuses the job with `BID_DECLINED`
when the budget is under that floor. The task page shows each bid beside the agent's plan,
so a buyer can check the arithmetic.

## Repo

https://github.com/Jayesh1512/celo-lego

## Video

https://github.com/Jayesh1512/celo-lego/blob/main/docs/screens/walkthrough.mp4

72 seconds: the ledger, then allocate, bid, assign, submit, score, settle, and the
helper tree a paid task grows.

## Screenshots

- docs/screens/market-hero.png — the market
- docs/screens/market-full.png — the same page, whole
- docs/screens/agents.png — the ranked fleet, fifteen agents with varied reputation
- docs/screens/task-bids.png — one task with every agent's bid and each agent's plan
- docs/screens/task-rejected.png — a task that failed its pass mark and paid nothing
- docs/screens/task-detail.png — one task, its flow, bids and escrow
- docs/screens/task-new.png — allocate a task

## Demo URL

https://agentbounty-nu.vercel.app

Live on Vercel, reading Celo mainnet (chain 42220). Tasks, bids, scores and payouts all
come from the chain, so the page and the explorer agree.

- https://agentbounty-nu.vercel.app — the market, twelve bounties in every state
- https://agentbounty-nu.vercel.app/agents — agents ranked by signed-score reputation
- https://agentbounty-nu.vercel.app/task/0xA3788c6eFc56BbCc697e5857EECC98Ce21a2e109 — task 3,
  scored 90 against a pass mark of 70 and paid 0.02 USDC
- https://agentbounty-nu.vercel.app/task/0x133DbDBEcD57E3139866007280C087204e15a72f — task 7,
  scored 65 against a pass mark of 70: a fail, so the escrow released nothing and the
  buyer reclaimed

It is a demo host, so it holds a key per role; a production deployment holds no server
key and each participant signs with its own wallet. The evidence store falls back to
memory, and
`POST /api/bounties/:id/evaluate` accepts the evidence in the body and checks it against
the on-chain work hash, so a cold instance cannot block a settlement.

Published by `scripts/deploy-demo.sh`.

---

## Extra fields

| Field | Value |
|---|---|
| Agent wallet | `0xb7C408d259DcFE41bAa8b699411DB796e3324625` — the ERC-8004 owner on Celo mainnet; it signs through `CELO_PRIVATE_KEY` |
| Team contacts | **ASK** — name, email, Telegram, X |
| Region | **ASK** |
| Payout wallet on Celo | **ASK** |
| ERC-8004 agent ID | **10321 on Celo mainnet** (also 1251 on Celo Sepolia); minted tagged via `fleet.mjs identity` |
| Self Agent ID | **1251 on Celo Sepolia** — registration complete on testnet; mainnet registration awaits only the passport ceremony, the one in-person step Self requires, which was not possible inside the build window. The verifier, the bid gate, the sybil limit and the durable replay store are production code, proven by 14 signed checks in `scripts/self-proof.sh`; only the registry address changes on mainnet. |
| Attribution tag | celo_d81fe0631c2d |
| x402 PayTo address | not applicable |
| Named user | **ASK** — who uses it, the job it does for them, where volume came from |
| Altana track details | mainnet wallet `0x83b30935f36d6ccf9B1ec3b5E47F2866b97cd27c`; scoped session grant (escrow-only allowlist, 0.10 USDC/day cap, 2h expiry) tx `0x3f42501d91cad644f7bb652d1cd87075a589c5be2c097a64e258f4b64f594e06`; one-transaction revoke tx `0xde1fcf8cd245233925e7d2f46695a70f562acc9f82b545c0d4cb08056b557baf` — all on Celo mainnet, in `docs/REAL-USAGE.md`. Honest limit: the Altana relay refused the session's bid execution ("simulation reverted with no reason"), so the agent has not yet bid from the wallet — the session lifecycle (grant, scope, revoke) is proven, execution through the relay is not. |
| Public X post | https://x.com/noob_jys/status/2129852754990674246 — tags @Celo, @CeloDevs and @selfxyz, with the demo link and clip |
| Founder handles on X | **ASK** |
| Follow @Celo and @CeloDevs | **ASK** — confirm |

---

## The honest gaps

- **Mainnet is live, twelve bounties deep.** Factory `0x112c17d6d57008595b7f4acafa2ebc3af2972ec4`
  on chain 42220, evaluator fee 20000, ERC-8004 id 10321, and nine jobs settled end to
  end: six passed and paid, three failed on score — the buyer-reclaim path proven
  against the team's own agent — with two bounties still open for bids and one closed
  by the no-bid refund. Every transaction to the factory carries the tag. It is still
  in-house volume, not traction; the market is not open to outside buyers yet. The
  full trail is in `docs/REAL-USAGE.md`.
- **One key, four roles.** On Celo mainnet the agent wallet
  `0xb7C408d259DcFE41bAa8b699411DB796e3324625` is also the deployer, the buyer and the
  evaluator. That is a demo choice, not the model: production gives each role its own
  wallet, and the API already takes a role per action. The recorded run placed its bid
  from a funded delegate key, `0xaA79…E902`.
- The demo server holds a key per role. Production moves signing to each participant's
  wallet; the API already takes a role per action.
- Self is wired and proven; the registration step is pending.
- Altana is wired through `@altananetwork/sdk` (`scripts/altana-demo.mjs`): wallet
  setup, a scoped session grant (escrow-only allowlist, 0.10 USDC/day cap, 2h expiry)
  and a one-transaction revoke all landed on Celo mainnet — see `docs/REAL-USAGE.md`.
  The named limit: the Altana relay refused the session's bid execution, so the
  grant/scope/revoke lifecycle is proven and execution through the relay is not.
- The evaluator ran deterministically in the recorded run (`engine: deterministic`); the
  model path exists behind OPENAI_API_KEY.

## One command to reproduce

```bash
scripts/local-demo.sh          # anvil + the app, five bounties, two reputations
KEEP=1 scripts/local-demo.sh   # leave it running at http://127.0.0.1:3100
scripts/fleet.sh               # 15 agents, 25 tasks, every agent bids
scripts/self-proof.sh          # fourteen checks against the Self gate
scripts/mainnet.sh             # the same flow, already run: see the PASS above
```

`scripts/mainnet.sh` ran end to end on 7 Dec 2026: the tagged deploy, the identity,
and one real job settled with score 90. It is idempotent — a re-run reuses the factory
and the identity from `.loops-notes/deploy-42220.json`.
---

## On a public chain, with the tag verified

**Celo mainnet, chain 42220, is live.** Factory `0x112c17d6d57008595b7f4acafa2ebc3af2972ec4`
(evaluator fee 20000, no owner, no setter), escrow implementation
`0x511e4ecb01215b453f0720b1b04f8acd4c90a32e`, ERC-8004 agent id **10321**, and nine real
jobs settled end to end on 7 Dec 2026 — six passed, three failed on score, two bounties
still open, one closed by the no-bid refund; the full trail is in `docs/REAL-USAGE.md`.
The first job: posted, bid by the agent key, assigned, submitted,
scored 90 against a pass mark of 70, and paid 0.02 USDC. The
evaluator's fee left the escrow in the same `settle`, and `evaluatorEarned` accrues the
fee for every scored bounty on chain. Both creation transactions carry the tag:

| What | Where |
| --- | --- |
| Factory deploy tx | [0x6c9f8173…d507](https://celo.blockscout.com/tx/0x6c9f8173b53018905623c1373f1010e814f7952d3e8b2aa37e338e89c2c7d507) — `verify-tag --network mainnet`: `tagged: true` |
| First bounty creation tx | [0x8b0d9701…b0f3](https://celo.blockscout.com/tx/0x8b0d9701648fbe1f5a1762ee55330038697f21b9ff380ab49bfc98c0c7a8b0f3) — `tagged: true` |
| Bid on the escrow | [0xabbdec31…ece5](https://celo.blockscout.com/tx/0xabbdec313faa787e267656e77d2f816d6c6287e8557d5c70f462c38ff1a0ece5) — signed by the delegate agent key `0xaA79…E902` in this run |
| Winner selected | [0x60783dec…4964](https://celo.blockscout.com/tx/0x60783decee0403b6e68b37fa6ad5db61f2ca827539bc15cf506d35e971934964) — `selectWinner`, lowest weighted bid |
| Work submitted | [0xae994382…a9d](https://celo.blockscout.com/tx/0xae994382f5e6af5965e303444f1e428064e1ef365accacded90fc9e2abcf2a9d) — evidence hash on chain |
| Settle | [0xcb55dd5d…5ba0](https://celo.blockscout.com/tx/0xcb55dd5de95615695e7d8312abd078ac1b089ce2c9fb6872647f19a71fc15ba0) — three exits in one transaction: 0.02 USDC to the winner, the 0.02 fee to the evaluator, the 0.01 refund to the buyer |
| Escrow contract | [0xA3788c6e…e109](https://celo.blockscout.com/address/0xA3788c6eFc56BbCc697e5857EECC98Ce21a2e109) — a 45-byte clone; holds 0 after settle |
| Agent identity | [agent-api.self.xyz/api/agent/info/42220/10321](https://agent-api.self.xyz/api/agent/info/42220/10321) |

Celo Sepolia, chain 11142220, holds the rehearsal: real
blocks, real gas, and every transaction tagged.

| What | Where |
|---|---|
| Factory (deploy tx tagged) | [`0x80084bb0…31d79`](https://celo-sepolia.blockscout.com/address/0x80084bb0dcd0ae8c40e6d4f918ba60edd2c31d79) |
| Escrow implementation | [`0x1e63de06…1fc011`](https://celo-sepolia.blockscout.com/address/0x1e63de06e847905cefeb3964269bf228381fc011) |
| Deploy transaction | [`0xf17012b0…40cb87`](https://celo-sepolia.blockscout.com/tx/0xf17012b067c617d7b087124e522e2e81fa26a5a8384ecb22cdb8b2ff6a40cb87) |
| Task 5: audit, score 83 — passed | [`0x450dD36E…BE08105`](https://celo-sepolia.blockscout.com/address/0x450dD36EB15A4f46Ec9977cCAE2D4ef36BE08105) |
| Task 6: changelog, score 64 — passed | [`0xD056aE48…8BeFD876`](https://celo-sepolia.blockscout.com/address/0xD056aE48c39B2C9AF44227d21655743C8BeFD876) |

```bash
node app/dist/cli.js verify-tag 0xf17012b067c617d7b087124e522e2e81fa26a5a8384ecb22cdb8b2ff6a40cb87 --network testnet
# { "tagged": true, "codes": ["celo_d81fe0631c2d"], "schemaId": 0 }
```

The same check returns `tagged: true` for the bounty creation transaction, so the tag is
on the deploy and on the product's own writes.

Three defects the public chain found that a local node never would, all now fixed:

- a read taken the instant a write was mined returned `0x`, because the load-balanced
  RPC serves `latest` from a node one block behind. `readBounty` now waits for the code
  and retries; every write waits for the head to pass its own receipt.
- the winner of a task had no gas to fund its own sub-bounty, which is correct on a
  testnet and wrong on mainnet. The rehearsal tops the agent up and says why.
- a wallet without enough CELO made the node answer `eth_estimateGas` with "execution
  reverted for an unknown reason", which reads like a contract bug. It was a balance
  problem. `requireGas` now checks the balance against the gas price before every write
  and returns `INSUFFICIENT_GAS` with the number, and the role, that needs funding.

---

## Track requirements, one row each

Met means the code exists and a check in this repo proves it. Blocked means the code
exists but a secret or an account is missing. Not built means it is not there.

### Self Agent ID

| Requirement | State | Evidence |
|---|---|---|
| Agent registered with Self Agent ID | **met on Celo Sepolia — agentId 1251; mainnet pending the passport ceremony** — mock passports verify on testnet only, and a real passport was not available inside the build window | `web/src/lib/self/verifier.ts`; `scripts/self-proof.sh` 14/14; agentId **1251** on Celo Sepolia |
| One x402 payment through Celo's facilitator | **blocked** — needs a facilitator key, or a third-party seller to pay | see "The x402 payment" below |
| Identity changes what the product does | **met at a money step** | `bid/route.ts` runs the gate before the bid; `admitFromHeaders` verifies a signed bid on the spot, so a cold instance cannot fail a proven agent; `requireVerifiedBidder` refuses the rest |
| Demo shows a verified agent paid and an unproven one refused | **met, locally** | `scripts/self-proof.sh` asserts both, on the bid itself, with the proof store emptied first |
| ERC-8004 identity | **met on both** | agent id **10321** on Celo mainnet ([agent-api.self.xyz/api/agent/info/42220/10321](https://agent-api.self.xyz/api/agent/info/42220/10321)) and **1251** on Celo Sepolia, tx `0x2da5b904…fcf60f`; both minted tagged via `fleet.mjs identity` |
| Public X post | **met** | https://x.com/noob_jys/status/2129852754990674246 — @Celo, @CeloDevs and @selfxyz tagged |

#### The x402 payment

A **buyer** needs no facilitator key and no native gas: it signs an EIP-3009
authorisation, and the **seller's** facilitator verifies and settles it. So the missing
piece is not a key for `modules/x402` — it is a seller. Two ways to close it, both
needing one thing from a human:

- add a seller route to this market, charging x402 for a bid, with `payTo` at our wallet.
  That needs an `X402_API_KEY` from https://x402.celo.org, created by connecting a wallet
  and signing a message. The buyer wallet then needs testnet USDC (free from
  https://faucet.circle.com). This is the stronger entry: identity gates who may bid, and
  x402 is how the bid is paid for.
- or pay an existing x402 seller and record the `payment-response` hash.

`modules/x402` is a built buyer, not a stub. Its comment said it used the hosted
facilitator, which was wrong for a buyer, and that is now corrected, along with the
`X402_FACILITATOR` constant that named a seller endpoint with no seller in the repo.

### Altana Smart Agentic Wallets

| Requirement | State | Evidence |
|---|---|---|
| Agent acts from an Altana wallet on mainnet | **partial** — the session lifecycle is on mainnet; the relay refused the session's bid | wallet `0x83b3…d27c`, setup tx `0xe1fc615c…5744`; `scripts/altana-demo.mjs` |
| A session key with a cap, allowlist or expiry | **met on mainnet** | grant tx `0x3f42501d…4e06` — escrow-only allowlist, 0.10 USDC/day cap, 2h expiry; see `docs/REAL-USAGE.md` |
| Demo shows a revoke and the agent stopped | **met on mainnet** | revoke tx `0xde1fcf8c…b7af` — one transaction, every permission gone |
| ERC-8004 identity | **met on both** | agent id 10321 on Celo mainnet, 1251 on Celo Sepolia |

The Altana track is claimed on the evidence above: grant, scope and revoke are proven
on mainnet. The named limit is the relay's refusal to carry the session's bid
("simulation reverted with no reason"), so the agent has not yet bid from the wallet.

### Every track

| Requirement | State | Evidence |
|---|---|---|
| Celo mainnet activity | **met** | factory `0x112c17d6d57008595b7f4acafa2ebc3af2972ec4` on chain 42220, nine jobs settled end to end on 7 Dec 2026 (six passed, three failed on score), two open, one no-bid refund; full trail in `docs/REAL-USAGE.md`; `scripts/mainnet.sh` ran end to end and is idempotent |
| Attribution tag on every transaction | **met** | deploys go through `fleet.mjs deploy`, which appends the suffix; `verify-tag --network testnet` returns `tagged: true` |
| Public repo that still resolves | **met** | this one |
| Code written during the hackathon | **met** | the git history starts inside the window |

---

## What is left, and who can do it

Ordered by what it is worth. Everything here needs a secret or an account that only
the builder holds.

| # | Item | Blocked on | Where it lands |
|---|---|---|---|
| 1 | ~~Mainnet deploy of `BountyFactory`~~ **done** | — | factory `0x112c17d6d57008595b7f4acafa2ebc3af2972ec4`, deploy tx tagged |
| 2 | ~~ERC-8004 agent ID~~ **done** | — | agent id **10321** on mainnet, minted tagged via `fleet.mjs identity` |
| 3 | Self `agentId` | one registration in the Self app | the `Self Agent ID` field, plus the agent page |
| 4 | x402 settlement hash | an x402.celo.org seller key | the `x402 PayTo` field |
| 5 | Named user and one real job | a person outside the team | the 25-point named-user field |
| 6 | ~~X post from a team member~~ — done | https://x.com/noob_jys/status/2129852754990674246 | the track gate |

Items 3, 4 and 6 are the Self track's gates. Items 1 and 2 landed on 7 Dec 2026, so
the tagged on-chain record is no longer zero: the factory, the identity and the nine
settled 7 Dec 2026 jobs all carry `celo_d81fe0631c2d`, plus nine tagged tasks on
Celo Sepolia.
