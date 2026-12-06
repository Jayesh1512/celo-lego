import type { Network } from './network';

/** What one bounty looks like to every caller of this module. */
export interface BountyRecord {
  bountyId: number;
  escrow: string;
  buyer: string;
  parentBountyId: number;
  token: string;
  budget: string;
  winner: string;
  winnerBid: string;
  bidDeadline: number;
  workDeadline: number;
  settleDeadline: number;
  passScore: number;
  status: 'open' | 'assigned' | 'submitted' | 'passed' | 'failed' | 'refunded';
  task: string;
  workHash: string;
  bidCount: number;
  bidders: { agent: string; bid: string; adjusted: string }[];
}

export interface PostArgs {
  task: string;
  amountAtomic: bigint;
  token: string;
  bidSeconds: number;
  workSeconds: number;
  settleSeconds: number;
  passScore: number;
  evaluator: string;
  parentBountyId: number;
  feeCurrency?: string;
}

export interface BountyCreated {
  hash: string;
  from: string;
  bountyId: number;
  escrow: string;
}

export interface SentWrite {
  hash: string;
  agent: string;
}

/**
 * The chain, as this module needs it. The service holds no viem types: that is
 * what lets it be read — and tested — without a node.
 */
export interface EscrowChain {
  read(net: Network, escrow: string): Promise<BountyRecord>;
  list(net: Network, factory: string, limit: number): Promise<BountyRecord[]>;
  post(net: Network, factory: string, args: PostArgs): Promise<BountyCreated>;
  bid(net: Network, escrow: string, amountAtomic: bigint, feeCurrency?: string): Promise<SentWrite>;
  assign(net: Network, escrow: string, agent: string | undefined, feeCurrency?: string): Promise<Omit<SentWrite, 'agent'> & { winner: string; winnerBid: string; selection: 'buyer' | 'contract' }>;
  submit(net: Network, escrow: string, workHash: string, feeCurrency?: string): Promise<Omit<SentWrite, 'agent'>>;
  settle(net: Network, escrow: string, score: number, nonce: bigint, deadline: bigint, signature: string, feeCurrency?: string): Promise<Omit<SentWrite, 'agent'>>;
  refund(net: Network, escrow: string, reason: 'failed' | 'no_bids' | 'silent', feeCurrency?: string): Promise<Omit<SentWrite, 'agent'>>;
  state(net: Network, escrow: string): Promise<{ status: string; winner: string; winnerBid: string; balance: string }>;
}