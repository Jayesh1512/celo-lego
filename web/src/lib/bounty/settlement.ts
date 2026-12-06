/**
 * The evaluator's signature.
 *
 * The domain and the struct are a contract with `BountyEscrow.settlementDigest`:
 * same name, version, chain and verifying factory; same fields, same order. If either
 * side changes, `settle` reverts — the safe failure.
 *
 * This signature can withhold a payout. It can never move money.
 */
import { hashTypedData, type Address, type Hex } from 'viem';
import { viemChain, type Network } from '../chain/network';
import { accountFor } from '../chain/wallet';

export const SETTLEMENT_TYPES = {
  Settlement: [
    { name: 'bountyId', type: 'uint256' },
    { name: 'escrow', type: 'address' },
    { name: 'workHash', type: 'bytes32' },
    { name: 'score', type: 'uint8' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export interface Settlement {
  bountyId: bigint;
  escrow: string;
  workHash: string;
  score: number;
  nonce: bigint;
  deadline: bigint;
}

export interface SignedSettlement {
  signature: string;
  digest: string;
  evaluator: string;
  nonce: string;
  deadline: number;
}

export function settlementDomain(net: Network, factory: string) {
  return {
    name: 'AgentBounty',
    version: '1',
    chainId: viemChain(net).id,
    verifyingContract: factory as Address,
  } as const;
}

export async function signSettlement(
  net: Network, factory: string, s: Settlement,
): Promise<SignedSettlement> {
  const account = accountFor('evaluator');
  const domain = settlementDomain(net, factory);
  const message = {
    bountyId: s.bountyId,
    escrow: s.escrow as Address,
    workHash: s.workHash as Hex,
    score: s.score,
    nonce: s.nonce,
    deadline: s.deadline,
  } as const;

  const digest = hashTypedData({ domain, types: SETTLEMENT_TYPES, primaryType: 'Settlement', message });
  const signature = await account.signTypedData({
    domain, types: SETTLEMENT_TYPES, primaryType: 'Settlement', message,
  });

  return {
    signature, digest, evaluator: account.address,
    nonce: s.nonce.toString(), deadline: Number(s.deadline),
  };
}

/** A nonce has to be unique per signature. A timestamp in ms is enough and never collides. */
export function freshNonce(): bigint {
  return BigInt(Date.now());
}

/** How long a signed score stays valid. Long enough to settle, short enough to matter. */
export function settlementDeadline(seconds = 3600): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + seconds);
}