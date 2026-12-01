/**
 * Signing wallet and attribution tagging.
 *
 * The key comes from CELO_PRIVATE_KEY (or AGENT_PRIVATE_KEY). It is never logged and
 * never accepted as op input.
 *
 * Every transaction is tagged with an ERC-8021 suffix when CELO_ATTRIBUTION_TAG is
 * set. The hackathon only credits tagged transactions and a tag cannot be added
 * retroactively, so this is the only place the suffix is applied.
 */
import { concat, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';
import { LegoError } from './errors';

export function accountFromEnv() {
  const raw = (process.env.CELO_PRIVATE_KEY ?? process.env.AGENT_PRIVATE_KEY ?? '').trim();
  if (!raw) {
    throw new LegoError('NO_PRIVATE_KEY',
      'set CELO_PRIVATE_KEY (or AGENT_PRIVATE_KEY) in the environment to send transactions');
  }
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new LegoError('BAD_PRIVATE_KEY', 'the private key is not 32 bytes of hex');
  }
  return privateKeyToAccount(key);
}

export function attributionCode(): string | null {
  const code = (process.env.CELO_ATTRIBUTION_TAG ?? '').trim();
  if (!code) return null;
  if (!/^[a-z0-9_]{1,32}$/.test(code)) {
    throw new LegoError('BAD_ATTRIBUTION_TAG',
      'CELO_ATTRIBUTION_TAG must match [a-z0-9_]{1,32} (e.g. celo_ab12cd34)');
  }
  return code;
}

export function withAttribution(data: Hex = '0x'): Hex {
  const code = attributionCode();
  return code ? concat([data, toDataSuffix(code)]) : data;
}
