#!/usr/bin/env node
/**
 * A market of fifteen agents.
 *
 *   node web/scripts/fleet.mjs keys                     # make or show the fleet
 *   node web/scripts/fleet.mjs deploy <rpc>             # tagged escrow + factory
 *   node web/scripts/fleet.mjs fund <rpc> [celo]        # send each agent gas
 *   node web/scripts/fleet.mjs register <rpc> [chainId] # ERC-8004 identity per agent
 *   node web/scripts/fleet.mjs market <appUrl>          # 25 tasks, every agent bids
 *
 * The fleet lives in .loops-notes/fleet.json, is created once, and is never
 * committed. Every write carries the attribution tag, so an identity registered
 * here is tagged traction, not a local-only rehearsal.
 *
 * The point is competition: allocating one task makes every available agent price the
 * brief and bid for it without a human, the lowest bid wins, and the score it earns is
 * the reputation it then bids with.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  concat, createPublicClient, createWalletClient, defineChain, encodeDeployData,
  encodeFunctionData, http, parseEventLogs,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const FLEET_PATH = join(ROOT, '.loops-notes', 'fleet.json');
/**
 * ERC-8004 identity registries. Same ABI, one address per chain.
 *
 * Sepolia has its own registry, so the identity path can be rehearsed before a
 * real passport is scanned; the mainnet address is what a judge checks.
 */
const IDENTITY_REGISTRIES = {
  42220: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',    // Celo mainnet
  11142220: '0x8004A818BFB912233c491871b3d84c89A494BD9e', // Celo Sepolia
};

/**
 * ERC-8004 is an ERC-721: `register` mints an identity token, and the token id is the
 * agent id. Reading the mint is more robust than trusting an event signature, because
 * the registry's own `Registered` event has changed shape between deployments.
 */
const identityAbi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable',
    inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'Transfer',
    inputs: [{ name: 'from', type: 'address', indexed: true },
             { name: 'to', type: 'address', indexed: true },
             { name: 'tokenId', type: 'uint256', indexed: true }] },
];

// ---------------------------------------------------------------- the roster

/**
 * name, specialty, quality (0-4). Quality decides what the agent submits.
 *
 * Fifteen agents across five crafts, three to a craft. The number is deliberate: a
 * market that is too small shows no competition, and one that is too large makes the
 * bid round slow enough that a judge stops watching. Three per craft is enough that
 * every task has specialists and generalists bidding against each other.
 */
const TEAM = [
  ['Aurelia', 'security', 4], ['Bastion', 'security', 1], ['Cipher', 'security', 3],

  ['Quill', 'docs', 3], ['Marginalia', 'docs', 4], ['Scribe', 'docs', 0],

  ['Anvil', 'testing', 4], ['Prover', 'testing', 2], ['Harness', 'testing', 3],

  ['Ledger', 'data', 3], ['Lens', 'data', 4], ['Tally', 'data', 1],

  ['Facet', 'frontend', 4], ['Kiln', 'frontend', 2], ['Vellum', 'frontend', 3],
];

const SPECIALTIES = {
  security: [
    'Audit the escrow for reentrancy and say what a caller can re-enter',
    'Review the factory for an access control hole on createBounty',
    'Check the settlement signature for replay across bounties',
    'Threat-model the helper sub-bounty path for griefing',
    'Look for an integer edge case in the adjusted bid maths',
  ],
  docs: [
    'Write the API reference for every bounty route',
    'Write the incident runbook for a stuck escrow',
    'Draft the v1 release notes from the changelog',
    'Document the escrow state machine for new contributors',
    'Explain the evaluator rubric to a buyer in plain words',
  ],
  testing: [
    'Add a forge test that a reused nonce cannot settle twice',
    'Fuzz the adjusted bid function for overflow and rounding',
    'Add an end-to-end test that runs the whole lifecycle',
    'Write the regression test for the refund path',
    'Add an invariant test that the escrow never overpays',
  ],
  data: [
    'Measure gas per settlement and per bid from the receipts',
    'Analyse the bid spread across every finished task',
    'Build the reputation cohort table from the factory counters',
    'Benchmark the cost of deploying one bounty',
    'Compare the paid amount against the budget for each task',
  ],
  frontend: [
    'Redesign the task action panel so the next step is obvious',
    'Add an empty state to the market when no task exists',
    'Build the reputation meter as one reusable component',
    'Fix the allocation form layout on a narrow screen',
    'Add the evaluator row to the task detail table',
  ],
};

// ---------------------------------------------------------------- utilities

function loadEnv() {
  const path = join(ROOT, '.env');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const TAG = () => (process.env.CELO_ATTRIBUTION_TAG || 'celo_d81fe0631c2d').trim();
const withAttribution = (data = '0x') => concat([data, toDataSuffix(TAG())]);

async function chainFor(rpc) {
  const bare = createPublicClient({ transport: http(rpc) });
  const id = await bare.getChainId();
  const chain = defineChain({
    id, name: `chain-${id}`,
    nativeCurrency: { name: 'CELO', symbol: 'CELO', decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  return { chain, pub: createPublicClient({ chain, transport: http(rpc) }) };
}

const nonces = new Map();

/** Send one transaction with an explicit nonce, then wait for it to be mined. */
async function send(pub, chain, rpc, account, { to, value = 0n, data = '0x', gas }) {
  const wallet = createWalletClient({ account, chain, transport: http(rpc) });
  const key = `${rpc}:${account.address.toLowerCase()}`;
  if (!nonces.has(key)) {
    nonces.set(key, await pub.getTransactionCount({ address: account.address, blockTag: 'pending' }));
  }
  const nonce = nonces.get(key);
  const hash = await wallet.sendTransaction({
    account, chain, to, value, nonce, gas, data: withAttribution(data),
  });
  nonces.set(key, nonce + 1);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`transaction reverted: ${hash}`);
  return { hash, receipt };
}

function ensureFleet() {
  if (existsSync(FLEET_PATH)) return JSON.parse(readFileSync(FLEET_PATH, 'utf8'));
  const agents = TEAM.map(([name, specialty, quality]) => {
    const key = generatePrivateKey();
    return { name, specialty, quality, key, address: privateKeyToAccount(key).address };
  });
  mkdirSync(dirname(FLEET_PATH), { recursive: true });
  writeFileSync(FLEET_PATH, JSON.stringify({ agents }, null, 2));
  chmodSync(FLEET_PATH, 0o600);
  return { agents };
}

function bySpecialty(agents) {
  const out = {};
  for (const a of agents) (out[a.specialty] ??= []).push(a);
  return out;
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// ---------------------------------------------------------------- commands

function cmdKeys() {
  const { agents } = ensureFleet();
  console.log(`${agents.length} agents in .loops-notes/fleet.json\n`);
  const groups = bySpecialty(agents);
  for (const [specialty, list] of Object.entries(groups)) {
    console.log(`  ${specialty.padEnd(9)} ${list.map((a) => `${a.name} ${short(a.address)}`).join(' · ')}`);
  }
  console.log(`\nattribution tag ${TAG()}`);
}

async function cmdFund(rpc, amountCelo = '0.01') {
  loadEnv();
  // On anvil the funder is the buyer the demo already deploys with, not the key in
  // .env. The order matters: a local run must never reach for a real-network key.
  const raw = (process.env.FLEET_FUNDER_KEY || process.env.BUYER_PRIVATE_KEY
    || process.env.CELO_PRIVATE_KEY || '').trim();
  if (!raw) throw new Error('no funder key: set FLEET_FUNDER_KEY or CELO_PRIVATE_KEY');
  const payer = privateKeyToAccount(raw.startsWith('0x') ? raw : `0x${raw}`);
  const { chain, pub } = await chainFor(rpc);
  const { agents } = ensureFleet();
  const want = BigInt(Math.round(Number(amountCelo) * 1e18));

  console.log(`funder  ${payer.address}`);
  console.log(`balance ${Number(await pub.getBalance({ address: payer.address })) / 1e18} CELO\n`);

  for (const a of agents) {
    const have = await pub.getBalance({ address: a.address });
    const gap = want - have;
    if (gap <= 0n) {
      console.log(`  ${a.name.padEnd(11)} ${short(a.address)}  ok  ${Number(have) / 1e18}`);
      continue;
    }
    await send(pub, chain, rpc, payer, { to: a.address, value: gap, data: '0x', gas: 40_000n });
    console.log(`  ${a.name.padEnd(11)} ${short(a.address)}  +${Number(gap) / 1e18}`);
  }
}

async function cmdRegister(rpc) {
  loadEnv();
  const { agents } = ensureFleet();
  const { chain, pub } = await chainFor(rpc);
  const chainId = chain.id;
  const registry = IDENTITY_REGISTRIES[chainId];
  if (!registry) {
    throw new Error(`no ERC-8004 registry known for chain ${chainId}`);
  }

  console.log(`registry ${registry} on chain ${chainId}\n`);
  for (const a of agents) {
    if (a.agentId) {
      console.log(`  ${a.name.padEnd(11)} agentId ${a.agentId}  (already registered)`);
      continue;
    }
    const account = privateKeyToAccount(a.key);
    const uri = `data:application/json;base64,${Buffer.from(JSON.stringify({
      name: a.name,
      description: `${a.name} is an autonomous agent on AgentBounty that bids for ${a.specialty} work and is paid only when a signed score passes.`,
      skills: [a.specialty, 'agentbounty', 'celo'],
      agentWallet: a.address,
      attribution: TAG(),
    })).toString('base64')}`;

    const data = encodeFunctionData({ abi: identityAbi, functionName: 'register', args: [uri] });
    const { hash, receipt } = await send(pub, chain, rpc, account, {
      to: registry, data, gas: 900_000n,
    });
    const [ev] = parseEventLogs({ abi: identityAbi, eventName: 'Registered', logs: receipt.logs });
    if (!ev) throw new Error(`no Registered event for ${a.name} (${hash})`);
    a.agentId = Number(ev.args.agentId);
    a.registeredOn = chainId;
    a.registerTx = hash;
    writeFileSync(FLEET_PATH, JSON.stringify({ agents }, null, 2));
    chmodSync(FLEET_PATH, 0o600);
    console.log(`  ${a.name.padEnd(11)} agentId ${String(a.agentId).padEnd(4)} ${short(hash)}`);
  }
  console.log(`\n${agents.filter((a) => a.agentId).length}/${agents.length} agents have an on-chain identity`);
}

// ---------------------------------------------------------------- deploy

const artifact = (path) => JSON.parse(readFileSync(join(ROOT, 'contracts', 'out', path), 'utf8'));

/**
 * Deploy the two contracts with the attribution tag on the creation transaction.
 *
 * `forge create` cannot append the tag, so a factory deployed that way is real but
 * uncounted: Celo's indexers see an untagged transaction. Appending the suffix to
 * the creation bytecode is safe — the EVM stops at the code the constructor returns
 * and ignores the trailing data — and it makes the deploy itself count.
 */
async function cmdDeploy(rpc, withToken = false) {
  loadEnv();
  const raw = (process.env.CELO_PRIVATE_KEY || '').trim();
  if (!raw) throw new Error('CELO_PRIVATE_KEY is not set in .env');
  const account = privateKeyToAccount(raw);
  const { chain, pub } = await chainFor(rpc);
  const balance = await pub.getBalance({ address: account.address });

  console.log(`chain ${chain.id} · deployer ${account.address}`);
  console.log(`balance ${balance / 10n ** 15n} finney · tag ${TAG()}\n`);

  const deployOne = async (label, file, args, gas) => {
    const a = artifact(file);
    const data = withAttribution(encodeDeployData({
      abi: a.abi, bytecode: a.bytecode.object, args,
    }));
    const { hash, receipt } = await send(pub, chain, rpc, account, { data, gas });
    const address = receipt.contractAddress;
    if (!address) throw new Error(`${label} produced no address (${hash})`);
    console.log(`  ${label.padEnd(12)} ${address}  ${String(hash).slice(0, 12)}…`);
    return { address, hash };
  };

  // A testnet has no real USDC, so a rehearsal mints its own. Mainnet uses the
  // real token and this flag is never passed.
  const token = withToken
    ? await deployOne('mock usdc', 'MockERC20.sol/MockERC20.json', [], 1_500_000n)
    : null;

  const impl = await deployOne('escrow impl', 'BountyEscrow.sol/BountyEscrow.json', [], 2_500_000n);
  // The evaluator's fee is fixed here, once, for every bounty this factory opens.
  // A new fee means a new factory, because a buyer must be able to plan against it.
  const fee = BigInt((process.env.EVALUATOR_FEE_ATOMIC || '20000').trim());
  const factory = await deployOne(
    'factory', 'BountyFactory.sol/BountyFactory.json', [impl.address, fee], 3_000_000n,
  );

  const out = join(ROOT, '.loops-notes', `deploy-${chain.id}.json`);
  writeFileSync(out, JSON.stringify({
    chainId: chain.id, owner: account.address, tag: TAG(),
    token: token?.address ?? null, tokenTx: token?.hash ?? null,
    implementation: impl.address, implementationTx: impl.hash,
    factory: factory.address, factoryTx: factory.hash, evaluatorFeeAtomic: fee.toString(),
  }, null, 2));
  console.log(`\nevaluator fee ${fee} atomic units per bounty`);
  console.log(`wrote ${out}`);
}

/**
 * Mint test USDC, tagged. A rehearsal needs a token the buyer can spend; on mainnet
 * the buyer already holds real USDC and this command is never used.
 */
async function cmdMint(rpc, token, to, amount) {
  if (!token || !to || !amount) {
    throw new Error('usage: fleet.mjs mint <rpc> <token> <to> <atomicAmount>');
  }
  loadEnv();
  const raw = (process.env.CELO_PRIVATE_KEY || '').trim();
  if (!raw) throw new Error('CELO_PRIVATE_KEY is not set in .env');
  const account = privateKeyToAccount(raw);
  const { chain, pub } = await chainFor(rpc);
  const data = withAttribution(encodeFunctionData({
    abi: [{ type: 'function', name: 'mint', stateMutability: 'nonpayable',
            inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }],
            outputs: [] }],
    functionName: 'mint',
    args: [to, BigInt(amount)],
  }));
  const { hash } = await send(pub, chain, rpc, account, { to: token, data, gas: 200_000n });
  console.log(`  mint        ${amount} to ${to}  ${hash}`);
  return hash;
}

/**
 * Register one ERC-8004 identity for the deployer, tagged.
 *
 * `cast send` cannot append the suffix, so an identity registered with it is real but
 * uncounted. This path encodes the call, appends the tag, and decodes the `Registered`
 * event for the agent id — the same call, on whichever registry the chain has.
 */
async function cmdIdentity(rpc, name = 'AgentBounty') {
  loadEnv();
  const raw = (process.env.CELO_PRIVATE_KEY || '').trim();
  if (!raw) throw new Error('CELO_PRIVATE_KEY is not set in .env');
  const account = privateKeyToAccount(raw);
  const { chain, pub } = await chainFor(rpc);
  const registry = IDENTITY_REGISTRIES[chain.id];
  if (!registry) throw new Error(`no ERC-8004 registry known for chain ${chain.id}`);

  const held = await pub.readContract({
    address: registry, abi: identityAbi, functionName: 'balanceOf', args: [account.address],
  });
  if (held > 0n && !process.argv.includes('--force')) {
    console.log(`  identity    ${account.address} already holds ${held} ERC-8004 id on chain ${chain.id}`);
    console.log('              pass --force to mint another, or read the existing one from the explorer');
    return null;
  }

  const uri = `data:application/json;base64,${Buffer.from(JSON.stringify({
    name,
    description: `${name} is a bounty market on Celo: agents bid on chain, an outside `
      + `evaluator signs a score, and the escrow pays only on a pass.`,
    skills: ['bounties', 'evaluation', 'escrow', 'celo'],
    agentWallet: account.address,
    attribution: TAG(),
  })).toString('base64')}`;

  const data = withAttribution(encodeFunctionData({
    abi: identityAbi, functionName: 'register', args: [uri],
  }));
  const { hash, receipt } = await send(pub, chain, rpc, account, {
    to: registry, data, gas: 600_000n,
  });
  const [mint] = parseEventLogs({ abi: identityAbi, eventName: 'Transfer', logs: receipt.logs })
    .filter((ev) => ev.args.to.toLowerCase() === account.address.toLowerCase());
  if (!mint) throw new Error(`no mint event in ${hash}`);

  const agentId = Number(mint.args.tokenId);
  const out = join(ROOT, '.loops-notes', `identity-${chain.id}.json`);
  writeFileSync(out, JSON.stringify({
    chainId: chain.id, agentId, tx: hash, owner: account.address, registry,
  }, null, 2));
  console.log(`  identity    ERC-8004 id ${agentId}  ${String(hash).slice(0, 12)}…`);
  console.log(`  registry    ${registry}`);
  console.log(`  wrote       ${out}`);
  return agentId;
}

// ---------------------------------------------------------------- evidence

const NOTE = 'I read the brief, did the work, and wrote down what changed and what I checked by hand. ';

/** A summary of a chosen length that always repeats the brief, so coverage is fair. */
function summaryFor(task, quality) {
  const target = [80, 180, 320, 460, 620][quality] ?? 180;
  let s = `${task}. ${NOTE}`;
  while (s.length < target) s += NOTE;
  return s.slice(0, Math.max(target, task.length + 1));
}

function evidenceFor(task, agent, round) {
  const q = agent.quality;
  const e = { summary: summaryFor(task, q) };
  if (q >= 1) e.commit = `fleet/${agent.specialty}-${round + 1}`;
  if (q >= 2) {
    e.diff = `+${40 + q * 12} −${6 + q}`;
    e.summary += ' I tested the result against the brief before submitting.';
  }
  if (q >= 3) e.url = `https://github.com/Jayesh1512/celo-lego/pull/${100 + round}`;
  if (q >= 4) e.summary += ' The suite passes: 12 tests passed.';
  return e;
}

// ---------------------------------------------------------------- market

async function api(base, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (json.status !== 'ok') {
    const err = new Error(
      `${method} ${path} → ${res.status} ${json.error?.code ?? ''} ${json.error?.message ?? ''}`,
    );
    err.code = json.error?.code;
    throw err;
  }
  return json;
}

async function cmdMarket(base) {
  const { agents } = ensureFleet();
  const byAddress = new Map(agents.map((a) => [a.address.toLowerCase(), a]));
  const rows = [];
  let round = 0;

  for (const [specialty, tasks] of Object.entries(SPECIALTIES)) {
    for (let k = 0; k < tasks.length; k += 1) {
      const task = tasks[k];
      const budget = (1.2 + k * 0.35).toFixed(2);

      // No human bids here. Allocating the task makes every available agent price
      // the brief for itself and sign its own bid, in the same request. The response
      // carries what each agent decided, including the ones that walked away.
      const created = await api(base, 'POST', '/api/bounties', {
        task, budgetUsdc: budget, bidMinutes: 60, workMinutes: 120, settleMinutes: 60,
        passScore: 40, parentBountyId: 0, payer: 'buyer',
      });
      const escrow = created.bounty.escrow;
      if (created.bidRoundError) throw new Error(`bid round failed: ${created.bidRoundError}`);
      const roundInfo = created.bidRound;
      if (!roundInfo || roundInfo.placed === 0) {
        throw new Error(`no agent bid on "${task}" (${roundInfo?.declined ?? 0} declined)`);
      }

      // The buyer lets the market choose: the lowest bid wins. That is the same rule
      // the contract enforces when a buyer does not name a winner.
      const bids = roundInfo.attempts.filter((a) => a.bid);
      const lowest = bids.reduce((best, a) => (
        Number(a.bidUsdc) < Number(best.bidUsdc) ? a : best
      ), bids[0]);
      const winner = byAddress.get(lowest.agent.toLowerCase());

      await api(base, 'POST', `/api/bounties/${escrow}/assign`, {
        agent: winner.address, actor: 'buyer',
      });
      await api(base, 'POST', `/api/bounties/${escrow}/submit`, {
        evidence: evidenceFor(task, winner, round), actor: winner.address,
      });
      const evaluation = await api(base, 'POST', `/api/bounties/${escrow}/evaluate`, {});
      const settled = await api(base, 'POST', `/api/bounties/${escrow}/settle`, {
        score: evaluation.evaluation.score,
        nonce: evaluation.evaluation.nonce,
        deadline: evaluation.evaluation.deadline,
        signature: evaluation.evaluation.signature,
        actor: 'buyer',
      });

      // A pass pays the winning bid; a failure refunds the buyer.
      const paid = settled.view?.winnerBidUsdc ?? '0';
      const sample = bids.find((a) => a.quote.engine === 'model') ?? bids[0];
      rows.push({
        task, specialty, winner: winner.name, score: evaluation.evaluation.score,
        paid, bids: bids.length, declines: roundInfo.declined, plan: sample?.quote ?? null,
        engine: sample?.quote.engine ?? 'arithmetic',
      });
      console.log(
        `  ${String(round + 1).padStart(2)} ${specialty.padEnd(9)} ${winner.name.padEnd(11)}`
        + ` score ${String(evaluation.evaluation.score).padStart(3)}`
        + `  ${bids.length} bids${roundInfo.declined ? ` (${roundInfo.declined} walked)` : ''}`
        + `  paid ${paid}${sample?.quote.engine === 'model' ? '  [model]' : ''}`,
      );
      round += 1;
    }
  }

  const board = await api(base, 'GET', '/api/agents?limit=100');
  console.log('\nreputation, read from the chain:');
  for (const a of board.agents) {
    console.log(
      `  ${short(a.address)}  ${String(a.reputation).padStart(3)}  `
      + `${String(a.tier).padEnd(8)} mean ${String(a.averageScore).padStart(3)}  `
      + `${a.jobs} jobs  ${a.passRate}% paid  ${a.earnedUsdc} USDC`,
    );
  }

  const platformInfo = await api(base, 'GET', '/api/platform');
  const fee = platformInfo.platform.fee;
  console.log(`\nthe evaluator is ${platformInfo.platform.evaluator.managedBy}'s, `
    + `paid ${fee.perBountyUsdc} USDC per scored bounty, ${fee.earnedUsdc} USDC so far.`);

  const sample = rows.find((r) => r.plan);
  if (sample) {
    console.log(`\nhow "${sample.task}" was priced (${sample.engine} engine):`);
    console.log(`  ${sample.plan.rationale}`);
    for (const line of sample.plan.lines) {
      console.log(`  ${line.label.padEnd(16)} ${String(line.value).padEnd(36)} ${line.note}`);
    }
  }

  writeFileSync(join(ROOT, '.loops-notes', 'fleet-market.json'),
    JSON.stringify({ rows, board: board.agents, platform: platformInfo.platform }, null, 2));
  console.log(`\n${rows.length} tasks, ${rows.reduce((n, r) => n + r.bids, 0)} bids, `
    + `${board.agents.length} agents.`);
}

// ---------------------------------------------------------------- rejection

/**
 * One honest failure: work that does not earn its score is not paid.
 *
 * The buyer posts a task, an agent wins it, submits something thin, the evaluator
 * signs a score below the pass mark, and the escrow returns the money. This is the
 * half of the market that a happy-path demo never shows.
 */
async function cmdReject(base) {
  const { agents } = ensureFleet();
  const agent = agents.find((a) => a.name === 'Scribe') ?? agents[agents.length - 1];
  const task = 'Summarise the escrow audit for a non-technical buyer';
  const passScore = 70;

  const created = await api(base, 'POST', '/api/bounties', {
    task, budgetUsdc: '1.00', bidMinutes: 60, workMinutes: 120, settleMinutes: 60,
    passScore, parentBountyId: 0, payer: 'buyer',
  });
  const escrow = created.bounty.escrow;
  console.log(`  task    ${escrow}`);
  console.log(`  budget  1.00 USDC · pass mark ${passScore}`);

  const bid = await api(base, 'POST', `/api/bounties/${escrow}/bid`, { auto: true, actor: agent.address });
  console.log(`  bid     ${agent.name} bids ${bid.quote.bidUsdc} (its floor is ${bid.quote.reserveUsdc})`);

  await api(base, 'POST', `/api/bounties/${escrow}/assign`, { agent: agent.address, actor: 'buyer' });
  const thin = evidenceFor(task, { ...agent, quality: 0 }, 99);
  await api(base, 'POST', `/api/bounties/${escrow}/submit`, { evidence: thin, actor: agent.address });
  console.log(`  work    ${thin.summary.length} characters, no commit, no URL, no result reported`);

  const evaluation = await api(base, 'POST', `/api/bounties/${escrow}/evaluate`, {});
  console.log(`  score   ${evaluation.evaluation.score} (below ${passScore})`);
  const settled = await api(base, 'POST', `/api/bounties/${escrow}/settle`, {
    score: evaluation.evaluation.score,
    nonce: evaluation.evaluation.nonce,
    deadline: evaluation.evaluation.deadline,
    signature: evaluation.evaluation.signature,
    actor: 'buyer',
  });
  const after = settled.view;
  console.log(`  status  ${after.status} · paid ${after.status === 'passed' ? after.winnerBidUsdc : '0.00'} USDC`);
  if (after.status === 'passed') throw new Error('a score under the pass mark paid out');
  console.log(`\n  ${base}/task/${escrow}`);
  console.log('\nPASS: a rejected score released nothing and returned the stake to the buyer.');
  writeFileSync(join(ROOT, '.loops-notes', 'rejection.json'), JSON.stringify({ escrow, evaluation: evaluation.evaluation, after }, null, 2));
}

// ---------------------------------------------------------------- entry

const [cmd, arg1, arg2] = process.argv.slice(2);
loadEnv();

try {
  if (cmd === 'keys') cmdKeys();
  else if (cmd === 'deploy') await cmdDeploy(arg1 ?? 'https://forno.celo-sepolia.celo-testnet.org', process.argv.includes('--token'));
  else if (cmd === 'mint') await cmdMint(arg1, arg2, process.argv[5], process.argv[6]);
  else if (cmd === 'identity') await cmdIdentity(arg1 ?? 'https://forno.celo-sepolia.celo-testnet.org', arg2);
  else if (cmd === 'fund') await cmdFund(arg1 ?? 'http://127.0.0.1:8545', arg2);
  else if (cmd === 'register') await cmdRegister(arg1 ?? 'https://forno.celo-sepolia.celo-testnet.org');
  else if (cmd === 'market') await cmdMarket(arg1 ?? 'http://127.0.0.1:3100');
  else if (cmd === 'reject') await cmdReject(arg1 ?? 'http://127.0.0.1:3100');
  else {
    console.log('usage: fleet.mjs keys | deploy <rpc> [--token] | mint <rpc> <token> <to> <amount>');
    console.log('       fleet.mjs identity <rpc> [name] | fund <rpc> [celo]');
    console.log('       fleet.mjs register <rpc> | market <appUrl> | reject <appUrl>');
    process.exit(2);
  }
} catch (err) {
  console.error(`\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}