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
import { readFileSync } from 'node:fs';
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

function rawKey(role: string): string {
  if (role.startsWith('0x')) {
    const hit = fleet().find((a) => a.address.toLowerCase() === role.toLowerCase());
    return hit?.key ?? '';
  }
  for (const name of KEYS[role as Role] ?? []) {
    const value = (process.env[name] ?? '').trim();
    if (value) return value;
  }
  return '';
}

/**
 * A market of twenty agents needs twenty keys, and twenty server processes to use
 * them would be silly. When BOUNTY_DEMO_KEYS points at a JSON file of
 * `{ agents: [{ address, key, name, specialty }] }`, an `actor` may be any of those
 * addresses and the server signs as that agent. The file is opt-in, gitignored, and
 * unset in production, so the default is still "three roles, three keys".
 */
export interface FleetAgent {
  address: string;
  key: string;
  name?: string;
  specialty?: string;
}

let fleetCache: { path: string; agents: FleetAgent[] } | null = null;

export function fleet(): FleetAgent[] {
  const path = (process.env.BOUNTY_DEMO_KEYS ?? '').trim();
  if (!path) return [];
  if (fleetCache?.path === path) return fleetCache.agents;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { agents?: FleetAgent[] };
    const agents = (parsed.agents ?? []).filter(
      (a) => /^0x[0-9a-fA-F]{40}$/.test(a.address ?? '') && /^0x[0-9a-fA-F]{64}$/.test(a.key ?? ''),
    );
    fleetCache = { path, agents };
    return agents;
  } catch {
    return [];
  }
}

/** Names and specialities only. Keys never leave this module. */
export function fleetRoster() {
  return fleet().map(({ address, name, specialty }) => ({ address, name, specialty }));
}

export function hasKey(role: string): boolean {
  return rawKey(role).length > 0;
}

export function accountFor(role: string) {
  const raw = rawKey(role);
  if (!raw) {
    const hint = role.startsWith('0x')
      ? `no key for ${role} in BOUNTY_DEMO_KEYS`
      : `no key for the ${role}: set ${(KEYS[role as Role] ?? []).join(' or ')}`;
    throw new AppError('NO_PRIVATE_KEY', hint, 503);
  }
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new AppError('BAD_PRIVATE_KEY', `the ${role} key is not 32 bytes of hex`, 500);
  }
  return privateKeyToAccount(key);
}

export function addressFor(role: string): string | null {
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