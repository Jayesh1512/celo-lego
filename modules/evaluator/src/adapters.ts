/**
 * EIP-712 signing for the escrow.
 *
 * The domain and the struct hash are a contract with BountyEscrow: the same name,
 * version, chain and factory, and the same field order. If either side reorders
 * a field, `settle` reverts — which is the safe failure.
 */
import { hashTypedData, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { Settlement, SettlementSigner, Signed } from './ports';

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

export function settlementDomain(net: Network, factory: string) {
  return {
    name: 'AgentBounty',
    version: '1',
    chainId: viemChain(net).id,
    verifyingContract: factory as Address,
  } as const;
}

function evaluatorAccount() {
  const raw = (process.env.EVALUATOR_PRIVATE_KEY ?? process.env.CELO_PRIVATE_KEY ?? '').trim();
  if (!raw) {
    throw new LegoError('NO_EVALUATOR_KEY',
      'set EVALUATOR_PRIVATE_KEY (or CELO_PRIVATE_KEY) to sign a settlement');
  }
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new LegoError('BAD_EVALUATOR_KEY', 'the evaluator key is not 32 bytes of hex');
  }
  return privateKeyToAccount(key);
}

export class LocalSettlementSigner implements SettlementSigner {
  address(): string {
    return evaluatorAccount().address;
  }

  async sign(net: Network, factory: string, s: Settlement): Promise<Signed> {
    const account = evaluatorAccount();
    const domain = settlementDomain(net, factory);
    const message = {
      bountyId: s.bountyId,
      escrow: s.escrow as Address,
      workHash: s.workHash as Hex,
      score: s.score,
      nonce: s.nonce,
      deadline: s.deadline,
    } as const;

    const digest = hashTypedData({
      domain, types: SETTLEMENT_TYPES, primaryType: 'Settlement', message,
    });

    const signature = await account.signTypedData({
      domain, types: SETTLEMENT_TYPES, primaryType: 'Settlement', message,
    });

    return { signature, digest, evaluator: account.address };
  }
}