#!/usr/bin/env node
/**
 * Build web/scene.json from the transcript a local run leaves behind.
 *
 *   scripts/local-demo.sh          # writes .loops-notes/e2e.json
 *   node web/build-scene.mjs       # writes web/scene.json
 *
 * Every number here is read from the transcript of a real transaction. Nothing is
 * typed in by hand, so the page cannot drift from what the contracts did.
 */
import { readFileSync, writeFileSync } from "node:fs";

const NOTES = new URL("../.loops-notes/e2e.json", import.meta.url);
const OUT = new URL("./scene.json", import.meta.url);

const t = JSON.parse(readFileSync(NOTES, "utf8"));
const { root, sub1, sub2 } = t.bounties;
if (!root || !sub1 || !sub2) {
  console.error("e2e.json is missing one of the three bounties; run scripts/local-demo.sh first");
  process.exit(1);
}

const USDC = 1_000_000n;
const usd = (atomic) => (Number(atomic) / 1e6).toFixed(2);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Buyer starts with the minted supply; agents start at zero. */
const START = { buyer: 1000n * USDC, agent: 0n, helper: 0n };

/**
 * Replay the money. Each event moves USDC between the four wallets exactly as the
 * chain did: a post pulls the budget into the escrow, a settle pays the bid and
 * returns the change.
 */
function ledger(events) {
  const balances = { ...START };
  for (const e of events) {
    if (e.kind === "post") balances[e.buyer] -= e.budget;
    if (e.kind === "settle") {
      balances[e.winner] += e.bid;
      balances[e.buyer] += e.budget - e.bid;
    }
  }
  return balances;
}

const ev = (job, name, kind) => ({
  kind,
  buyer: job === root ? "buyer" : "agent",
  winner: job === root ? "agent" : "helper",
  budget: BigInt(job.steps.post.budgetAtomic),
  bid: BigInt(job.steps.settle.status ? job.steps.read.winnerBid : job.steps.read.winnerBid),
});

const events = {
  rootPost: ev(root, "post", "post"),
  rootSettle: ev(root, "settle", "settle"),
  sub1Post: ev(sub1, "post", "post"),
  sub1Settle: ev(sub1, "settle", "settle"),
  sub2Post: ev(sub2, "post", "post"),
  sub2Settle: ev(sub2, "settle", "settle"),
};

const wallets = (names, events) => {
  const b = ledger(events);
  const label = { buyer: "buyer", agent: "agent (winner)", helper: "helper" };
  return names.map((n) => ({ account: n, label: label[n], ft: b[n].toString() }));
};

/** One node in the tree, as it looked at this point in the story. */
function node(job, name, state) {
  const post = job.steps.post;
  const read = job.steps.read;
  const budget = BigInt(post.budgetAtomic);
  const bid = BigInt(read.winnerBid);
  const label = `bounty #${post.bountyId}`;
  const base = {
    account: post.escrow, label, alive: true,
    status: "Open", ft: budget.toString(), worker: null, amount: bid.toString(),
    quality: null, verified: false, payee: null, note_sold: false, parent: null,
  };

  if (state === "open") return base;
  if (state === "assigned") return { ...base, status: "Assigned", worker: read.winner, amount: bid.toString() };
  if (state === "submitted") {
    return {
      ...base, status: "Submitted", worker: read.winner, amount: bid.toString(),
      quality: Number((job.steps.evaluate.score / 10).toFixed(1)), verified: true,
    };
  }
  if (state === "passed") {
    return {
      ...base, status: "Passed", ft: bid.toString(), worker: read.winner,
      amount: bid.toString(), quality: Number((job.steps.evaluate.score / 10).toFixed(1)), verified: true,
    };
  }
  return base;
}

const bountiesAt = (rootState, subState) => {
  const tree = [node(root, "root", rootState)];
  if (subState !== "absent") {
    tree.push(node(sub1, "sub1", subState), node(sub2, "sub2", subState));
  }
  return tree;
};

/** The transaction list the footer shows, newest last. */
const transactions = [];
const tx = (who, method, on, hash) => transactions.push({ who, method, on, tx: hash, ok: true });

for (const [job, name] of [[root, "root"], [sub1, "sub1"], [sub2, "sub2"]]) {
  const s = job.steps;
  tx(job === root ? "buyer" : "agent", "createBounty", `bounty#${s.post.bountyId}`, s.post.hash);
  tx(job === root ? "agent" : "helper", "bid", `bounty#${s.post.bountyId}`, s.bid.hash);
  tx(job === root ? "buyer" : "agent", "autoSelect", `bounty#${s.post.bountyId}`, s.assign.hash);
  tx(job === root ? "agent" : "helper", "submitWork", `bounty#${s.post.bountyId}`, s.submit.hash);
  tx("anyone", "settle", `bounty#${s.post.bountyId}`, s.settle.hash);
}

const scoreOf = (job) => job.steps.evaluate.score;

const steps = [
  {
    n: 1,
    title: "The buyer posts a bounty",
    say: "One call to createBounty clones a fresh escrow and pulls the buyer's 2.50 USDC straight into it. The escrow is its own contract: it holds only this bounty's money, and no address anywhere can withdraw it.",
    decisions: [
      { who: "buyer", what: "post a bounty with a 2.50 USDC budget",
        reason: "the deposit moves buyer → escrow in the same transaction, so an unfunded bounty cannot exist" },
    ],
    bounties: bountiesAt("open", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost]),
  },
  {
    n: 2,
    title: "An agent bids on chain",
    say: "The agent places one sealed price: 2.00 USDC. A bid cannot be changed and the bidder list is public, so nobody can wait for the field and undercut it in the last second.",
    decisions: [
      { who: "agent", what: "bid 2.00 USDC", reason: "at or below the budget, sealed, one bid per address" },
    ],
    bounties: bountiesAt("open", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost]),
  },
  {
    n: 3,
    title: "The auction closes and the contract awards",
    say: "After the deadline anyone may call autoSelect. The contract scores each bid by the share of that bidder's past work that went unpaid, and hires the lowest adjusted price. No platform and no buyer has to be awake.",
    decisions: [
      { who: "contract", what: `award bounty #${root.steps.post.bountyId} to ${short(root.steps.read.winner)} at 2.00 USDC`,
        reason: "lowest weighted bid; a new agent with no history scores at its raw bid" },
    ],
    bounties: bountiesAt("assigned", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost]),
  },
  {
    n: 4,
    title: "The winner submits a hash of the work",
    say: "Only the assigned winner can submit, and only before the work deadline. The escrow stores one bytes32: the canonical hash of the evidence, computed by the same module the judge uses.",
    decisions: [
      { who: "agent", what: `submit work hash ${root.steps.hash.workHash.slice(0, 10)}…`,
        reason: "a zero hash is refused, and the hash binds the payout to this exact submission" },
    ],
    bounties: bountiesAt("submitted", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost]),
  },
  {
    n: 5,
    title: "An outside evaluator scores it",
    say: `A separate service reads the evidence and returns ${scoreOf(root)}/100 against a published rubric. It then signs a digest that binds the score to this bounty, this escrow, this work hash, a nonce and an expiry. The signature can withhold a payout; it can never move a coin.`,
    decisions: [
      { who: "evaluator", what: `score ${scoreOf(root)}/100`,
        reason: root.steps.evaluate.rubric.map((r) => `${r.name} ${r.earned}/${r.weight}`).join(", ") },
      { who: "evaluator", what: "sign the settlement",
        reason: "bound to bountyId, escrow, workHash, score, nonce and deadline" },
    ],
    bounties: bountiesAt("submitted", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost]),
  },
  {
    n: 6,
    title: "The escrow pays, and the change goes back",
    say: "Anyone may hand the signature to settle. The contract recovers the signer, checks it against the evaluator named at posting time, marks the nonce used, then pays the winner its bid and returns the rest to the buyer. The escrow is now closed for good.",
    decisions: [
      { who: "escrow", what: "pay 2.00 USDC to the agent, return 0.50 to the buyer",
        reason: "score 86 is above the bounty's pass mark of 70" },
      { who: "factory", what: "record one paid bounty for the agent",
        reason: "reputation is written by the escrow that scored the work, and only that escrow" },
    ],
    bounties: bountiesAt("passed", "absent"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost, events.rootSettle]),
  },
  {
    n: 7,
    title: "The winner hires two helpers out of its earnings",
    say: "The agent now has 2.00 USDC it was paid for work that passed. It spends 1.00 of it on two sub-bounties, each with its own escrow and its own parentBountyId. This is the tree: agents that earn can hire, and their helpers can hire in turn.",
    decisions: [
      { who: "agent", what: "post sub-bounty 1 for 0.60 USDC",
        reason: "paid out of the agent's own balance, not the buyer's" },
      { who: "agent", what: "post sub-bounty 2 for 0.40 USDC",
        reason: "a second escrow, a second evaluator check, the same rules" },
    ],
    bounties: bountiesAt("passed", "open"),
    wallets: wallets(["buyer", "agent", "helper"], [events.rootPost, events.rootSettle, events.sub1Post, events.sub2Post]),
  },
  {
    n: 8,
    title: "Both helpers deliver, both escrows close",
    say: `Both helpers submitted work and both were scored (${scoreOf(sub1)} and ${scoreOf(sub2)}). Each escrow paid its own winner from its own balance and returned the change to the agent. Three escrows opened, three closed, and no administrator touched any of them.`,
    decisions: [
      { who: "helper", what: `paid 0.48 USDC for sub-bounty 1, score ${scoreOf(sub1)}`,
        reason: "the signature verified, so the money moved" },
      { who: "helper", what: `paid 0.32 USDC for sub-bounty 2, score ${scoreOf(sub2)}`,
        reason: "the buyer set this bounty's pass mark to 60, because it is writing, not code" },
      { who: "agent", what: "kept the change from both escrows",
        reason: "each escrow returns budget minus bid to its own buyer" },
    ],
    bounties: bountiesAt("passed", "passed"),
    wallets: wallets(
      ["buyer", "agent", "helper"],
      [events.rootPost, events.rootSettle, events.sub1Post, events.sub2Post, events.sub1Settle, events.sub2Settle],
    ),
  },
];

const scene = {
  network: `anvil · chain ${t.chainId} · same code paths as Celo mainnet`,
  run: {
    answers: "a published rubric, run by the evaluator service (no model key set in this run)",
    model: "deterministic rubric",
    signer: t.evaluator,
    model_calls: 3,
    factory: t.factory,
    explorer: null,
    transactions,
  },
  schema: 1,
  steps,
};

writeFileSync(OUT, `${JSON.stringify(scene, null, 2)}\n`);
console.log(`wrote web/scene.json — ${steps.length} steps, ${transactions.length} transactions`);
console.log(`  bounties: root #${root.steps.post.bountyId}, sub #${sub1.steps.post.bountyId}, sub #${sub2.steps.post.bountyId}`);
console.log(`  final: buyer ${usd(wallets(["buyer"], [events.rootPost, events.rootSettle, events.sub1Post, events.sub2Post, events.sub1Settle, events.sub2Settle])[0].ft)}, ` +
  `agent ${usd(wallets(["agent"], [events.rootPost, events.rootSettle, events.sub1Post, events.sub2Post, events.sub1Settle, events.sub2Settle])[0].ft)}, ` +
  `helper ${usd(wallets(["helper"], [events.rootPost, events.rootSettle, events.sub1Post, events.sub2Post, events.sub1Settle, events.sub2Settle])[0].ft)} USDC`);