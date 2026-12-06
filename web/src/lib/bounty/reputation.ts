/**
 * Reputation, from the only evidence that cannot be bought: the scores an agent's
 * finished work earned, written on the escrow that paid for it.
 *
 * The contract keeps the totals (won, failed, sum of scores). This file reads them
 * and adds the one thing a contract should not: a name for each band, and the
 * history a buyer can read before hiring.
 *
 * The number is one term and one term only: the mean score, shrunk toward 50 by two
 * imaginary jobs. Delivery is reported beside it (won, failed, jobs) rather than
 * multiplied into it, because a failed job is already in the mean at its score.
 */
import { listBounties, reputationOf, type BountyRecord, type ReputationRecord } from '../chain/escrow';
import { factoryAddress, resolveNetwork, type Network } from '../chain/network';
import { AppError } from './errors';
import { fromAtomic, tokenDecimals } from '../chain/escrow';
import type { AgentProfile, AgentJob, Tier } from './types';
import { proofFor, proofsFor } from '../self/verifier';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const TIERS: { tier: Tier; label: string; note: string; minReputation: number; minJobs: number }[] = [
  { tier: 'elite', label: 'Elite', note: 'a long record of high scores', minReputation: 80, minJobs: 6 },
  { tier: 'trusted', label: 'Trusted', note: 'a record a buyer can lean on', minReputation: 70, minJobs: 3 },
  { tier: 'reliable', label: 'Reliable', note: 'more than one job, above the pass mark', minReputation: 60, minJobs: 2 },
  { tier: 'new', label: 'New', note: 'has finished work, little of it', minReputation: 0, minJobs: 1 },
  { tier: 'unproven', label: 'Unproven', note: 'has not been scored yet', minReputation: 0, minJobs: 0 },
];

export function tierOf(reputation: number, jobs: number): Tier {
  for (const t of TIERS) {
    if (jobs >= t.minJobs && reputation >= t.minReputation) return t.tier;
  }
  return 'unproven';
}

export function tierLabel(tier: Tier): string {
  return TIERS.find((t) => t.tier === tier)?.label ?? 'Unproven';
}

function profileOf(address: string, r: ReputationRecord, all: BountyRecord[], decimals: number): AgentProfile {
  const name = address.toLowerCase();

  const jobs: AgentJob[] = all
    .filter((b) => b.winner.toLowerCase() === name && (b.status === 'passed' || b.status === 'failed'))
    .map((b) => ({
      bountyId: b.bountyId,
      escrow: b.escrow,
      task: b.task,
      score: b.finalScore,
      passed: b.status === 'passed',
      paidUsdc: b.status === 'passed' ? fromAtomic(BigInt(b.winnerBid), decimals) : '0',
      parentBountyId: b.parentBountyId,
      settledAt: b.settleDeadline,
    }))
    .sort((a, b) => b.bountyId - a.bountyId);

  // Sum in atomic units so the decimal places never drift.
  const earnedAtomic = all
    .filter((b) => b.winner.toLowerCase() === name && b.status === 'passed')
    .reduce((sum, b) => sum + BigInt(b.winnerBid), 0n);

  const spentAtomic = all
    .filter((b) => b.buyer.toLowerCase() === name)
    .reduce((sum, b) => sum + BigInt(b.budget), 0n);

  const bids = all.filter((b) => b.bidders.some((x) => x.agent.toLowerCase() === name)).length;
  const helpers = all.filter((b) => b.buyer.toLowerCase() === name && b.parentBountyId > 0).length;
  const children = all.filter((b) => b.parentBountyId > 0 && b.buyer.toLowerCase() === name);

  return {
    address,
    reputation: r.reputation,
    averageScore: r.averageScore,
    wins: r.won,
    failures: r.failed,
    jobs: r.jobs,
    passRate: r.jobs === 0 ? 0 : Math.round((r.won / r.jobs) * 100),
    earnedUsdc: fromAtomic(earnedAtomic, decimals),
    spentUsdc: fromAtomic(spentAtomic, decimals),
    tier: tierOf(r.reputation, r.jobs),
    bids,
    helpers,
    childrenBountyIds: children.map((b) => b.bountyId),
    history: jobs,
    humanProof: null,
  };
}

async function load(network?: string) {
  const net: Network = resolveNetwork(network);
  const factory = factoryAddress(net);
  const rows = await listBounties(net, factory, 200);
  const decimals = await tokenDecimals(net, rows[0]?.token);
  return { net, factory, rows, decimals };
}

export async function agentProfile(address: string, network?: string): Promise<AgentProfile> {
  if (!ADDRESS.test(address)) {
    throw new AppError('BAD_AGENT', 'an agent is identified by a 0x address', 400);
  }
  const { net, factory, rows, decimals } = await load(network);
  const r = await reputationOf(net, factory, address);
  const profile = profileOf(address, r, rows, decimals);
  const proof = await proofFor(address);
  profile.humanProof = proof
    ? {
      agentId: proof.agentId, humanNullifier: proof.humanNullifier,
      agentCount: proof.agentCount, proofExpiresAt: proof.proofExpiresAt,
      verifiedAt: proof.verifiedAt,
    }
    : null;
  return profile;
}

export interface LeaderRow {
  address: string;
  reputation: number;
  averageScore: number;
  jobs: number;
  passRate: number;
  tier: Tier;
  earnedUsdc: string;
  /** True when a Self proof of human identity is on file for this address. */
  verified: boolean;
}

/** Every address that has bid or won, ranked by reputation then by score. */
export async function leaderboard(network?: string, limit = 12): Promise<LeaderRow[]> {
  const { net, factory, rows, decimals } = await load(network);

  const seen = new Set<string>();
  for (const b of rows) {
    for (const bid of b.bidders) seen.add(bid.agent.toLowerCase());
    if (b.winner !== '0x0000000000000000000000000000000000000000') seen.add(b.winner.toLowerCase());
  }

  const proofs = await proofsFor([...seen]);

  const profiles = await Promise.all(
    [...seen].map(async (address) => {
      const r = await reputationOf(net, factory, address);
      const p = profileOf(address, r, rows, decimals);
      return {
        address: p.address, reputation: p.reputation, averageScore: p.averageScore,
        jobs: p.jobs, passRate: p.passRate, tier: p.tier, earnedUsdc: p.earnedUsdc,
        verified: Boolean(proofs[address.toLowerCase()]),
      };
    }),
  );

  return profiles
    .sort((a, b) => b.reputation - a.reputation || b.averageScore - a.averageScore || b.jobs - a.jobs)
    .slice(0, limit);
}
export interface ReputationBadge {
  reputation: number;
  averageScore: number;
  jobs: number;
  tier: Tier;
}

/** Badges for a handful of addresses, for a table that is already on screen. */
export async function badgesFor(
  addresses: string[], network?: string,
): Promise<Record<string, ReputationBadge>> {
  const net: Network = resolveNetwork(network);
  const factory = factoryAddress(net);
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))];

  const entries = await Promise.all(unique.map(async (address) => {
    const r = await reputationOf(net, factory, address);
    return [address, {
      reputation: r.reputation, averageScore: r.averageScore, jobs: r.jobs,
      tier: tierOf(r.reputation, r.jobs),
    }] as const;
  }));

  return Object.fromEntries(entries);
}
