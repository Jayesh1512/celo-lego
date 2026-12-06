/**
 * Who signs a transaction, and the tag that goes with it.
 *
 * Three roles act on this market: the buyer who funds a task, the agent who does it,
 * and the evaluator who scores it. Each may have its own key. In production a wallet
 * signs; here the key comes from the server environment so the demo can move without
 * a browser extension.
 *
 * Every transaction carries the ERC-8021 attribution suffix. The hackathon only
 * credits tagged transactions and a tag cannot be added after the fact.
 */
import { concat, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';
import { AppError } from '../bounty/errors';

export type Role = 'buyer' | 'agent' | 'helper' | 'evaluator';

const KEYS: Record<Role, string[]> = {
  buyer: ['BUYER_PRIVATE_KEY', 'CELO_PRIVATE_KEY'],
  agent: ['AGENT_PRIVATE_KEY', 'CELO_PRIVATE_KEY'],
  helper: ['HELPER_PRIVATE_KEY', 'AGENT_PRIVATE_KEY', 'CELO_PRIVATE_KEY'],
  evaluator: ['EVALUATOR_PRIVATE_KEY', 'CELO_PRIVATE_KEY'],
};

/** The project's own tag, used when nothing else is configured. */
const DEFAULT_TAG = 'celo_d81fe0631c2d';

function rawKey(role: Role): string {
  for (const name of KEYS[role]) {
    const value = (process.env[name] ?? '').trim();
    if (value) return value;
  }
  return '';
}

export function hasKey(role: Role): boolean {
  return rawKey(role).length > 0;
}

export function accountFor(role: Role) {
  const raw = rawKey(role);
  if (!raw) {
    throw new AppError('NO_PRIVATE_KEY',
      `no key for the ${role}: set ${KEYS[role].join(' or ')}`, 503);
  }
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new AppError('BAD_PRIVATE_KEY', `the ${role} key is not 32 bytes of hex`, 500);
  }
  return privateKeyToAccount(key);
}

export function addressFor(role: Role): string | null {
  try {
    return accountFor(role).address;
  } catch {
    return null;
  }
}

export function attributionTag(): string {
  const raw = (process.env.CELO_ATTRIBUTION_TAG ?? '').trim() || DEFAULT_TAG;
  if (!/^[a-z0-9_]{1,32}$/.test(raw)) {
    throw new AppError('BAD_ATTRIBUTION_TAG',
      'CELO_ATTRIBUTION_TAG must match [a-z0-9_]{1,32}', 500);
  }
  return raw;
}

export function withAttribution(data: Hex = '0x'): Hex {
  return concat([data, toDataSuffix(attributionTag())]);
}