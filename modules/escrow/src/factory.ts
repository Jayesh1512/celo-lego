/**
 * Where the AgentBounty factory lives.
 *
 * The factory is deployed once per network, so its address is configuration, not
 * a constant. Leaving it unset is an error, not a default: a wrong address would
 * send a buyer's money nowhere.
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

/** The evaluator the buyer trusts when it does not name one. */
export function defaultEvaluator(): string {
  const raw = (process.env.BOUNTY_EVALUATOR ?? '').trim();
  if (!raw) {
    throw new LegoError('NO_EVALUATOR',
      'set BOUNTY_EVALUATOR to the address whose signature this bounty will trust');
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    throw new LegoError('BAD_EVALUATOR', `BOUNTY_EVALUATOR is not a 0x address: ${JSON.stringify(raw)}`);
  }
  return raw;
}