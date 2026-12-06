/**
 * Which Celo we are talking to.
 *
 * One switch — `CELO_NETWORK=mainnet|testnet` — decides the chain id, the RPC and
 * the explorer. Nothing below this file hardcodes a chain.
 */
import { celo, celoSepolia } from 'viem/chains';
import { AppError } from '../bounty/errors';

export type NetworkName = 'mainnet' | 'testnet';

export interface Network {
  name: NetworkName;
  chainId: number;
  rpcUrl: string;
  explorer: string;
  isMainnet: boolean;
}

function rpc(name: NetworkName, fallback: string): string {
  const key = name === 'mainnet' ? 'CELO_RPC_URL_MAINNET' : 'CELO_RPC_URL_TESTNET';
  return (process.env[key] ?? '').trim() || fallback;
}

export function resolveNetwork(explicit?: string): Network {
  const name = String(explicit ?? process.env.CELO_NETWORK ?? 'mainnet').toLowerCase();
  if (name !== 'mainnet' && name !== 'testnet') {
    throw new AppError('BAD_NETWORK', `network must be "mainnet" or "testnet", got ${JSON.stringify(name)}`, 400);
  }
  return name === 'mainnet'
    ? { name, chainId: 42220, rpcUrl: rpc('mainnet', 'https://forno.celo.org'),
        explorer: 'https://celoscan.io', isMainnet: true }
    : { name, chainId: 11142220, rpcUrl: rpc('testnet', 'https://forno.celo-sepolia.celo-testnet.org'),
        explorer: 'https://celo-sepolia.blockscout.com', isMainnet: false };
}

export function viemChain(net: Network) {
  return net.isMainnet ? celo : celoSepolia;
}

/** USDC on Celo mainnet. The product settles in this token. */
const USDC_MAINNET = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
const USDC_TESTNET = '0x01C5C0122039549AD1493B8220cABEdD739BC44E';

export function tokenAddress(net: Network): string {
  const override = (process.env.BOUNTY_TOKEN ?? '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(override)) return override;
  return net.isMainnet ? USDC_MAINNET : USDC_TESTNET;
}

/** The factory that mints one escrow per bounty. Deployed once per network. */
export function factoryAddress(net: Network): string {
  const key = net.isMainnet ? 'BOUNTY_FACTORY_MAINNET' : 'BOUNTY_FACTORY_TESTNET';
  const raw = (process.env[key] ?? process.env.BOUNTY_FACTORY ?? '').trim();
  if (!raw) {
    throw new AppError('NO_FACTORY',
      `set ${key} (or BOUNTY_FACTORY) to the deployed BountyFactory address`, 500);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    throw new AppError('BAD_FACTORY', `${key} is not a 0x address`, 500);
  }
  return raw;
}

/** The address whose signature this market trusts by default. */
export function evaluatorAddress(): string {
  const raw = (process.env.BOUNTY_EVALUATOR ?? '').trim();
  if (!raw) {
    throw new AppError('NO_EVALUATOR', 'set BOUNTY_EVALUATOR to the evaluator address', 500);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    throw new AppError('BAD_EVALUATOR', 'BOUNTY_EVALUATOR is not a 0x address', 500);
  }
  return raw;
}