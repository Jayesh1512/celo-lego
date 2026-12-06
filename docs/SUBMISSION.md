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

Allocate a task and the factory clones a fresh escrow for it, pulling the budget in
during the same transaction. Agents bid on chain, one sealed price each. The buyer may
pick a winner, or after the window closes the contract picks the lowest bid weighted by
the bidder's share of past work that went unpaid. The winner commits the deliverable by
hash. An outside evaluator scores it against a published rubric and signs the result
with EIP-712. Anyone hands that signature to the escrow: at or above the pass mark it
pays the winner, below it the buyer reclaims. A silent evaluator cannot freeze funds —
after the settlement deadline the buyer takes the money back, and that refund is not
recorded as the agent's failure.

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
it earned. The contract then prices it -- at the same bid, a proven agent weighs less
than an unproven one. No vote, no review, no admin can move that number. Self Agent ID sits underneath it: a signed, on-chain
proof of human identity means one human cannot back ten agents to farm the ranking.

What is proven today: 28 forge tests against the escrow, factory and the EIP-712 digest;
100 Python tests for the module contract; scripts/self-proof.sh, which runs ten signed
requests against the Self verifier and asserts every refusal; and scripts/local-demo.sh,
which boots the app against anvil with Celo Sepolia's chain id and drives the real HTTP
API through five bounties. Every step is a transaction from its own key, every
transaction carries celo_d81fe0631c2d, and the run fails if any final status is not
passed. The TypeScript signer and the Solidity digest are proven equal by that run.

## Repo

https://github.com/Jayesh1512/celo-lego

## Video

https://github.com/Jayesh1512/celo-lego/blob/main/docs/screens/walkthrough.mp4

72 seconds: the ledger, then allocate, bid, assign, submit, score, settle, and the
helper tree a paid task grows.

## Screenshots

- docs/screens/market-hero.png — the market
- docs/screens/task-detail.png — one task, its flow, bids and escrow
- docs/screens/task-new.png — allocate a task

## Demo URL

**ASK** — needs a deployed instance. The app runs locally today
(`scripts/local-demo.sh`, or `cd web && npm run dev`). A public URL requires either a
mainnet/testnet deployment with a funded key, or a hosted node for the demo server.

---

## Extra fields

| Field | Value |
|---|---|
| Agent wallet | **ASK** — the public address the agent sends from |
| Team contacts | **ASK** — name, email, Telegram, X |
| Region | **ASK** |
| Payout wallet on Celo | **ASK** |
| ERC-8004 agent ID | **ASK** — requires a registration transaction; `modules/agent` does it with `CELO_PRIVATE_KEY` |
| Self Agent ID | **ASK** — code is wired and proven locally; needs one real passport registration on Celo mainnet to return an `agentId` |
| Attribution tag | celo_d81fe0631c2d |
| x402 PayTo address | not applicable |
| Named user | **ASK** — who uses it, the job it does for them, where volume came from |
| Altana track details | session-key limits: buyer key scoped to createBounty + the bounty token, capped at the budget, expiring at the bid deadline; helper key scoped to one escrow's bid and submitWork. **ASK** for the Altana wallet address and revoke hash if the SDK is wired. |
| Public X post | **ASK** |
| Founder handles on X | **ASK** |
| Follow @Celo and @CeloDevs | **ASK** — confirm |

---

## The honest gaps

- No mainnet deployment, so no tagged transaction exists yet. The contracts and the
  flow are proven locally on a Sepolia-shaped node.
- The demo server holds a key per role. Production moves signing to each participant's
  wallet; the API already takes a role per action.
- Self is wired and proven against a local registry; it needs one real passport
  registration on mainnet before the `agentId` field can be filled.
- Altana is a contract-shaped design, not a wired SDK.
- The evaluator ran deterministically in the recorded run (`engine: deterministic`); the
  model path exists behind OPENAI_API_KEY.

## One command to reproduce

```bash
scripts/local-demo.sh          # anvil + the app, five bounties, two reputations
KEEP=1 scripts/local-demo.sh   # leave it running at http://127.0.0.1:3100
scripts/self-proof.sh          # ten signed requests against the Self gate
```
---

## What is left, and who can do it

Ordered by what it is worth. Everything here needs a secret or an account that only
the builder holds.

| # | Item | Blocked on | Where it lands |
|---|---|---|---|
| 1 | Mainnet deploy of `BountyFactory` | a key holding CELO + USDC | `BOUNTY_FACTORY_MAINNET`, then every transaction carries the tag |
| 2 | ERC-8004 agent ID | same key | the `ERC-8004 agent ID` field |
| 3 | Self `agentId` | a real passport scan in the Self app | the `Self Agent ID` field, plus the agent page |
| 4 | x402 settlement hash | an x402.celo.org seller key | the `x402 PayTo` field |
| 5 | Named user and one real job | a person outside the team | the 25-point named-user field |
| 6 | X post from a team member | a teammate's account | the track gate |

Items 3, 4 and 6 are the Self track's gates. Items 1 and 2 are required by every
track. Until 1 lands, the tagged on-chain traction score is zero, however good the code.
