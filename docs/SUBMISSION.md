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

What is proven today: 24 forge tests against the escrow, factory and the EIP-712 digest;
100 Python tests for the module contract; and scripts/local-demo.sh, which boots the app
against anvil with Celo Sepolia's chain id and drives the real HTTP API through one task
and two sub-bounties. Every step is a transaction from its own key, every transaction
carries celo_d81fe0631c2d, and the run fails if any final status is not passed. The
TypeScript signer and the Solidity digest are proven equal by that run.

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
| Self Agent ID | optional: only for the Self track |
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
- Altana and Self are a contract-shaped design, not wired SDKs.
- The evaluator ran deterministically in the recorded run (`engine: deterministic`); the
  model path exists behind OPENAI_API_KEY.

## One command to reproduce

```bash
scripts/local-demo.sh          # boots anvil + the app, drives one task and two sub-bounties
KEEP=1 scripts/local-demo.sh   # leave it running at http://127.0.0.1:3100
```