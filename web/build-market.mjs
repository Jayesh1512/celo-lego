#!/usr/bin/env node
/**
 * Build web/market.json for hire-tree's market page from our own transcript.
 *
 *   scripts/local-demo.sh        # writes .loops-notes/e2e.json
 *   node web/build-market.mjs    # writes web/market.json
 *
 * The page expects a market: agents, rounds, plans, and the parts each agent
 * won. We have one round with three parts, because that is what the contracts
 * actually did. Nothing here is invented except the human labels.
 */
import { readFileSync, writeFileSync } from "node:fs";

const t = JSON.parse(readFileSync(new URL("../.loops-notes/e2e.json", import.meta.url), "utf8"));
const { root, sub1, sub2 } = t.bounties;
if (!root || !sub1 || !sub2) {
  console.error("e2e.json is missing a bounty; run scripts/local-demo.sh first");
  process.exit(1);
}

const score10 = (b) => Number((b.score / 10).toFixed(1));
const usd = (atomic) => Number(atomic) / 1e6;

const AGENT = t.agent;
const HELPER = t.helper;
const BUYER = t.buyer;
const ROOT_ESCROW = root.escrow;

const bids = (who, price) => [{ agent: who, price }];

const parts = [
  {
    id: 1, root: ROOT_ESCROW, job: root.escrow, winner: AGENT,
    price: usd(root.steps.read.winnerBid), score: score10(root),
    paid: root.status === "passed", fired: root.status !== "passed",
    level: 1, bids: bids(AGENT, usd(root.steps.read.winnerBid)),
  },
  {
    id: 2, root: ROOT_ESCROW, job: sub1.escrow, winner: HELPER, parent: 1,
    price: usd(sub1.steps.read.winnerBid), score: score10(sub1),
    paid: sub1.status === "passed", fired: sub1.status !== "passed",
    level: 2, bids: bids(HELPER, usd(sub1.steps.read.winnerBid)),
  },
  {
    id: 3, root: ROOT_ESCROW, job: sub2.escrow, winner: HELPER, parent: 1,
    price: usd(sub2.steps.read.winnerBid), score: score10(sub2),
    paid: sub2.status === "passed", fired: sub2.status !== "passed",
    level: 2, bids: bids(HELPER, usd(sub2.steps.read.winnerBid)),
  },
];

const agents = [
  { agent: AGENT, name: "Escrow Auditor", skill: "research", strategy: "contractor",
    earned: usd(root.steps.read.winnerBid) },
  { agent: HELPER, name: "Report Writer", skill: "summary", strategy: "steady",
    earned: usd(sub1.steps.read.winnerBid) + usd(sub2.steps.read.winnerBid) },
];

const out = {
  network: t.network,
  source: "local anvil run, Celo Sepolia chain id",
  job_budget: usd(root.steps.post.budgetAtomic),
  agents,
  rounds: [
    {
      round: 1,
      plans: [{
        brief: root.steps.read.task,
        why: "a signed score decides the payout, and the winner pays its helpers from what it earned",
        lead: AGENT,
      }],
      intents: [{ root: ROOT_ESCROW, client: BUYER }],
      parts,
    },
  ],
};

writeFileSync(new URL("./market.json", import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote web/market.json — ${parts.length} parts, ${agents.length} agents, ${out.job_budget} USDC root budget`);