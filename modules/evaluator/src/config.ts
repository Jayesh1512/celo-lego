/**
 * Where the AgentBounty factory lives, and which key signs scores.
 *
 * Duplicated from the escrow module on purpose: modules are independent programs,
 * and one must never import another's source.
 */
import { LegoError } from './errors';
import type { Network } from './network';

export function factoryAddress(net: Network): string {
  const key = net.isMainnet ? 'BOUNTY_FACTORY_MAINNET' : 'BOUNTY_FACTORY_TESTNET';
  const raw = (process.env[key] ?? process.env.BOUNTY_FACTORY ?? '').trim();
  if (!raw) {
    throw new LegoError('NO_FACTORY',
      `set ${key} (or BOUNTY_FACTORY) to the deployed BountyFactory address`);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    throw new LegoError('BAD_FACTORY', `${key} is not a 0x address: ${JSON.stringify(raw)}`);
  }
  return raw;
}

/** The pass mark used by `run`. The escrow's own passScore decides the payout. */
export function defaultPassScore(): number {
  const raw = Number(process.env.BOUNTY_PASS_SCORE ?? 70);
  return Number.isInteger(raw) && raw >= 0 && raw <= 100 ? raw : 70;
}