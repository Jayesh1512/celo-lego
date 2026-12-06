import type { Network } from './network';

/** What one settlement looks like before it is signed. */
export interface Settlement {
  bountyId: bigint;
  escrow: string;
  workHash: string;
  score: number;
  nonce: bigint;
  deadline: bigint;
}

export interface Signed {
  signature: string;
  digest: string;
  evaluator: string;
}

/**
 * The evaluator's only privileged act: producing a signature the escrow will
 * accept. It can withhold a payout and it can never move a coin.
 */
export interface SettlementSigner {
  address(): string;
  sign(net: Network, factory: string, settlement: Settlement): Promise<Signed>;
}