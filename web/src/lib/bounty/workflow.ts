/**
 * The end-to-end task lifecycle.
 *
 * Allocate a task → its own escrow is funded → agents bid → a winner is assigned →
 * work is submitted → the evaluator signs a score → the escrow pays on a pass, or
 * refunds the buyer. Every step below is one on-chain action, and each one refuses
 * when the previous step has not happened.
 *
 * This file is the product. It imports chain I/O and never the other way round.
 */
import {
  readBounty, listBounties, escrowOf, createBounty, placeBid, assignWinner, submitWork,
  settleOnChain, refundOnChain, toAtomic, fromAtomic, tokenDecimals,
  type BountyRecord,
} from '../chain/escrow';
import {
  resolveNetwork, factoryAddress, tokenAddress, evaluatorAddress, type Network,
} from '../chain/network';
import { addressFor, attributionTag, fleetRoster, type Role } from '../chain/wallet';
import { reputationOf } from '../chain/escrow';
import { AppError } from './errors';
import { readEvidence, workHashOf, type Evidence } from './evidence';
import {
  DEFAULTS, readBudget, readDeadline, readMinutes, readNonce, readPassScore, readScore,
  readTask, requireAssigned, requireAssignable, requireOpen, requireSubmitted,
} from './policy';
import { judge } from './rubric';
import { freshNonce, settlementDeadline, signSettlement } from './settlement';
import { estimateBid, type Quote } from './estimator';
import { loadSubmission, saveQuote, saveSubmission } from './store';
import type { BountyView, Evaluation, NextStep } from './types';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Which key signs this step. The demo server holds all of them. */
export type Actor = string; // 'buyer' | 'agent' | 'helper', or an address in the demo fleet

export type { BountyView, Evaluation, NextStep };

export interface AllocateInput {
  task?: unknown;
  budgetUsdc?: unknown;
  bidMinutes?: unknown;
  workMinutes?: unknown;
  settleMinutes?: unknown;
  passScore?: unknown;
  parentBountyId?: unknown;
  evaluator?: unknown;
  network?: unknown;
  payer?: Actor;
}

const decimalsCache = new Map<string, number>();

async function decimalsOf(net: Network, token: string): Promise<number> {
  const key = `${net.name}:${token.toLowerCase()}`;
  const cached = decimalsCache.get(key);
  if (cached !== undefined) return cached;
  const value = await tokenDecimals(net, token);
  decimalsCache.set(key, value);
  return value;
}

function nextStepOf(b: BountyRecord): NextStep {
  switch (b.status) {
    case 'open': return b.bidDeadline * 1000 > Date.now() ? 'bid' : 'assign';
    case 'assigned': return 'submit';
    case 'submitted': return 'evaluate';
    case 'failed': return 'refund';
    default: return 'done';
  }
}

async function toView(net: Network, b: BountyRecord): Promise<BountyView> {
  const decimals = await decimalsOf(net, b.token);
  return {
    bountyId: b.bountyId,
    escrow: b.escrow,
    buyer: b.buyer,
    parentBountyId: b.parentBountyId,
    token: b.token,
    tokenSymbol: 'USDC',
    budget: b.budget,
    budgetUsdc: fromAtomic(b.budget, decimals),
    evaluator: b.evaluator,
    winner: b.winner,
    winnerBid: b.winnerBid,
    winnerBidUsdc: b.winnerBid === '0' ? '0' : fromAtomic(b.winnerBid, decimals),
    bidDeadline: b.bidDeadline,
    workDeadline: b.workDeadline,
    settleDeadline: b.settleDeadline,
    passScore: b.passScore,
    status: b.status,
    task: b.task,
    workHash: b.workHash,
    finalScore: b.finalScore,
    bidCount: b.bidCount,
    bids: b.bidders.map((bid) => ({
      ...bid,
      bidUsdc: fromAtomic(bid.bid, decimals),
      adjustedUsdc: fromAtomic(bid.adjusted, decimals + 18),
    })),
    bidOpen: b.status === 'open' && b.bidDeadline * 1000 > Date.now(),
    nextStep: nextStepOf(b),
    network: net.name,
    factory: factoryAddress(net),
    explorerUrl: `${net.explorer}/address/${b.escrow}`,
  };
}

function networkOf(value: unknown): Network {
  return resolveNetwork(typeof value === 'string' ? value : undefined);
}

function idOf(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new AppError('BAD_BOUNTY_ID', 'the bounty id must be a whole number of at least 1');
  }
  return n;
}

/** Resolve a bounty by escrow address or by id. */
export async function getBounty(idOrEscrow: string, network?: string): Promise<BountyView> {
  const net = resolveNetwork(network);
  const raw = String(idOrEscrow ?? '').trim();
  if (!raw) throw new AppError('BAD_BOUNTY_ID', 'a bounty address or id is required');
  const escrow = ADDRESS.test(raw) ? raw : await escrowOf(net, factoryAddress(net), idOf(raw));
  const b = await readBounty(net, escrow);
  if (!b.task) throw new AppError('NO_BOUNTY', `there is no bounty at ${escrow}`, 404);
  return toView(net, b);
}

export async function market(limit = 50, network?: string): Promise<BountyView[]> {
  const net = resolveNetwork(network);
  const rows = await listBounties(net, factoryAddress(net), limit);
  return Promise.all(rows.map((b) => toView(net, b)));
}

/** Step 1: allocate a task. The money leaves the buyer's balance and lands in a new escrow. */
export async function allocateTask(input: AllocateInput): Promise<BountyView & { hash: string; attributionTag: string }> {
  const net = networkOf(input.network);
  const task = readTask(input.task);
  const budgetUsdc = readBudget(input.budgetUsdc);
  const bidMinutes = readMinutes(input.bidMinutes, 'bidMinutes', DEFAULTS.bidMinutes);
  const workMinutes = readMinutes(input.workMinutes, 'workMinutes', DEFAULTS.workMinutes);
  const settleMinutes = readMinutes(input.settleMinutes, 'settleMinutes', DEFAULTS.settleMinutes);
  const passScore = readPassScore(input.passScore);
  const parentBountyId = Number(input.parentBountyId ?? 0);
  if (!Number.isInteger(parentBountyId) || parentBountyId < 0) {
    throw new AppError('BAD_PARENT', 'parentBountyId must be zero or a bounty id');
  }

  // The evaluator is pinned by the deployment, not chosen per bounty. A buyer that
  // could name its own scorer could pass its own work, so a request that tries to
  // is refused rather than quietly overridden.
  const pinned = evaluatorAddress();
  if (typeof input.evaluator === 'string' && ADDRESS.test(input.evaluator)
      && input.evaluator.toLowerCase() !== pinned.toLowerCase()) {
    throw new AppError(
      'EVALUATOR_NOT_PINNED',
      `this market scores every bounty with ${pinned}; a buyer cannot pick its own evaluator`,
      400,
    );
  }
  const evaluator = pinned;

  const factory = factoryAddress(net);
  const token = tokenAddress(net);
  const decimals = await decimalsOf(net, token);
  const amountAtomic = toAtomic(budgetUsdc, decimals);

  const created = await createBounty(net, factory, {
    task,
    amountAtomic,
    token,
    bidSeconds: bidMinutes * 60,
    workSeconds: workMinutes * 60,
    settleSeconds: settleMinutes * 60,
    passScore,
    evaluator,
    parentBountyId,
  }, input.payer === 'agent' ? 'agent' : 'buyer');

  const view = await toView(net, await readBounty(net, created.escrow));
  return { ...view, hash: created.hash, attributionTag: attributionTag() };
}

/** Step 2: place a bid. One sealed price, at or below the budget. */
export async function bidOnBounty(
  escrow: string, amountUsdc: unknown, network?: string, actor: Actor = 'agent',
): Promise<{ escrow: string; agent: string; amountAtomic: string; amountUsdc: string; hash: string; view: BountyView }> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  requireOpen(b);

  const decimals = await decimalsOf(net, b.token);
  const amountAtomic = toAtomic(String(amountUsdc ?? ''), decimals);
  if (amountAtomic > BigInt(b.budget)) {
    throw new AppError('BID_ABOVE_BUDGET',
      `a bid of ${amountUsdc} is above the budget of ${fromAtomic(b.budget, decimals)} USDC`);
  }

  const sent = await placeBid(net, escrow, amountAtomic, actor);
  return {
    escrow, agent: sent.agent, amountAtomic: amountAtomic.toString(),
    amountUsdc: fromAtomic(amountAtomic.toString(), decimals), hash: sent.hash,
    view: await toView(net, await readBounty(net, escrow)),
  };
}

/**
 * Step 3: assign the winner.
 *
 * The buyer may name an agent. Left alone after the bid window, the contract picks
 * the lowest bid adjusted by how much of that agent's past work went unpaid.
 */
export async function pickWinner(
  escrow: string, agent?: string, network?: string, actor: Actor = 'buyer',
): Promise<{ escrow: string; winner: string; winnerBid: string; selection: 'buyer' | 'contract'; hash: string; view: BountyView }> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  requireAssignable(b);

  if (agent) {
    if (!ADDRESS.test(agent)) throw new AppError('BAD_AGENT', 'the agent must be a 0x address');
    if (!b.bidders.some((x) => x.agent.toLowerCase() === agent.toLowerCase())) {
      throw new AppError('NOT_A_BIDDER', `${agent} did not bid on bounty ${b.bountyId}`);
    }
  } else if (b.bidDeadline * 1000 > Date.now()) {
    throw new AppError('BIDDING_OPEN',
      'bidding is still open; name an agent, or wait for the window to close', 409);
  }

  const result = await assignWinner(net, escrow, agent, actor);
  return {
    escrow, winner: result.winner, winnerBid: result.winnerBid, selection: result.selection,
    hash: result.hash, view: await toView(net, await readBounty(net, escrow)),
  };
}

/**
 * Step 4: the winner submits the deliverable.
 *
 * The hash is computed from the evidence here, so the artefact and the on-chain
 * commitment cannot drift. The evidence itself is kept for the evaluator.
 */
export async function submitDeliverable(
  escrow: string, rawEvidence: unknown, network?: string, actor: Actor = 'agent',
): Promise<{ escrow: string; workHash: string; hash: string; view: BountyView }> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  requireAssigned(b);

  const agent = addressFor(actor);
  if (!agent || agent.toLowerCase() !== b.winner.toLowerCase()) {
    throw new AppError('NOT_THE_WINNER', 'only the assigned winner can submit this work', 403);
  }

  let evidence: Evidence;
  try {
    evidence = readEvidence(rawEvidence);
  } catch (err) {
    throw new AppError('BAD_EVIDENCE', err instanceof Error ? err.message : String(err));
  }

  const workHash = workHashOf(evidence);
  const sent = await submitWork(net, escrow, workHash, actor);
  await saveSubmission(escrow, evidence, workHash);

  return { escrow, workHash, hash: sent.hash, view: await toView(net, await readBounty(net, escrow)) };
}

/**
 * Step 5: score the work and sign the score.
 *
 * No money moves here. The evaluator produces one signature that binds this bounty,
 * this work hash, this score and one nonce. The escrow will check it before it pays.
 */
export async function evaluateSubmission(
  escrow: string, rawEvidence: unknown, network?: string,
): Promise<Evaluation> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  requireSubmitted(b);

  const supplied = rawEvidence ? readEvidence(rawEvidence) : await loadSubmission(escrow);
  if (!supplied) {
    throw new AppError('NO_EVIDENCE', 'no submitted work was found for this bounty', 409);
  }

  const workHash = workHashOf(supplied);
  if (workHash.toLowerCase() !== b.workHash.toLowerCase()) {
    throw new AppError('WORK_HASH_MISMATCH',
      'the evidence does not match the hash the winner wrote on chain', 409);
  }

  const verdict = await judge(b.task, supplied, b.passScore);
  const nonce = freshNonce();
  const deadline = settlementDeadline();
  const signed = await signSettlement(net, factoryAddress(net), {
    bountyId: BigInt(b.bountyId), escrow, workHash, score: verdict.score, nonce, deadline,
  });

  return {
    escrow, bountyId: b.bountyId, workHash, score: verdict.score, passed: verdict.passed,
    passScore: b.passScore, rationale: verdict.rationale, engine: verdict.engine,
    rubric: verdict.rubric, signature: signed.signature, digest: signed.digest,
    evaluator: signed.evaluator, nonce: signed.nonce, deadline: signed.deadline,
  };
}

/**
 * Step 6: hand the signed score to the escrow.
 *
 * Anyone may call this. That is deliberate: neither side can hide a result, and a
 * passing score cannot be sat on to starve the worker.
 */
export async function settleSigned(
  escrow: string,
  input: { score: unknown; nonce: unknown; deadline: unknown; signature: unknown },
  network?: string, actor: Actor = 'buyer',
): Promise<{ escrow: string; bountyStatus: string; passed: boolean; hash: string; view: BountyView }> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  requireSubmitted(b);

  const score = readScore(input.score);
  const nonce = readNonce(input.nonce);
  const deadline = readDeadline(input.deadline);
  const signature = String(input.signature ?? '').trim();
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new AppError('BAD_SIGNATURE', 'the signature must be 65 bytes of 0x hex');
  }

  const sent = await settleOnChain(net, escrow, score, nonce, deadline, signature, actor);
  const after = await readBounty(net, escrow);
  return {
    escrow, bountyStatus: after.status, passed: after.status === 'passed', hash: sent.hash,
    view: await toView(net, after),
  };
}

/** Step 7 (or 4 after a failed score): return the money to the buyer. */
export async function refundBounty(
  escrow: string, reason: 'failed' | 'no_bids' | 'silent', network?: string, actor: Actor = 'buyer',
): Promise<{ escrow: string; bountyStatus: string; hash: string; view: BountyView }> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  if (!['failed', 'no_bids', 'silent'].includes(reason)) {
    throw new AppError('BAD_REASON', 'reason must be failed, no_bids or silent');
  }
  const sent = await refundOnChain(net, escrow, reason, actor);
  const after = await readBounty(net, escrow);
  return { escrow, bountyStatus: after.status, hash: sent.hash, view: await toView(net, after) };
}

/** Who the server can act as, so the UI can show it without leaking a key. */
export function actors() {
  // When the demo holds a fleet instead of three keys, the first two agents stand in
  // for the agent and helper roles so the page still has someone to act as.
  const fleetKeys = fleetRoster().map((a) => a.address);
  return {
    buyer: addressFor('buyer'),
    agent: addressFor('agent') ?? fleetKeys[0] ?? null,
    helper: addressFor('helper') ?? fleetKeys[1] ?? null,
    evaluator: addressFor('evaluator'),
    fleet: fleetRoster(),
  };
}

export type { Role };
// ------------------------------------------------------------- the agent's plan

/**
 * What this agent would bid on this task, and why.
 *
 * Read-only: nothing is signed and nothing moves. The agent's own reputation comes
 * from the factory, so a proven agent prices higher than a new one on the same brief.
 */
export async function quoteBid(escrow: string, agent: string, network?: string): Promise<Quote> {
  const net = resolveNetwork(network);
  const b = await readBounty(net, escrow);
  const decimals = await decimalsOf(net, b.token);
  const budget = Number(fromAtomic(b.budget, decimals));

  let reputation = 0;
  try {
    reputation = (await reputationOf(net, factoryAddress(net), agent)).reputation;
  } catch { /* pricing still works without a record */ }

  const roster = fleetRoster().find((a) => a.address.toLowerCase() === agent.toLowerCase());
  return estimateBid(b.task, budget, {
    address: agent,
    specialty: roster?.specialty ?? undefined,
    reputation,
  });
}

/**
 * Bid without a human in the loop.
 *
 * The agent prices the task, refuses if the budget is under its floor, and otherwise
 * signs the bid itself. The quote is kept beside the escrow so a buyer can see the
 * arithmetic after the fact.
 */
export async function autoBid(
  escrow: string, signer: string, network?: string,
): Promise<{ bid: Awaited<ReturnType<typeof bidOnBounty>>; quote: Quote }> {
  // `signer` is a role name or a bare address. The role is what finds the key, so it
  // must survive to the bid; the address is only what reads the agent's record.
  const address = signer.startsWith('0x') ? signer : addressFor(signer);
  if (!address) throw new AppError('NO_PRIVATE_KEY', `no key for ${signer}`, 503);

  const quote = await quoteBid(escrow, address, network);
  if (!quote.bid) {
    throw new AppError('BID_DECLINED', quote.rationale, 409);
  }
  const bid = await bidOnBounty(escrow, quote.bidUsdc.toFixed(2), network, signer);
  await saveQuote(escrow, quote);
  return { bid, quote };
}
