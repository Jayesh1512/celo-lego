/**
 * Network configuration — one switch for mainnet and testnet.
 *
 * Every module resolves its network from (in order) the op's `network` field, then
 * CELO_NETWORK, then mainnet. Nothing else hardcodes a chain.
 */
import { celo, celoSepolia } from 'viem/chains';
import { LegoError } from './errors';

export type NetworkName = 'mainnet' | 'testnet';

export interface Network {
  name: NetworkName;
  caip2: string;
  chainId: number;
  rpcUrl: string;
  explorer: string;
  isMainnet: boolean;
}

export const NETWORKS: Record<NetworkName, Network> = {
  mainnet: {
    name: 'mainnet', caip2: 'eip155:42220', chainId: 42220,
    rpcUrl: process.env.CELO_RPC_URL_MAINNET ?? 'https://forno.celo.org',
    explorer: 'https://celoscan.io', isMainnet: true,
  },
  testnet: {
    name: 'testnet', caip2: 'eip155:11142220', chainId: 11142220,
    rpcUrl: process.env.CELO_RPC_URL_TESTNET ?? 'https://forno.celo-sepolia.celo-testnet.org',
    explorer: 'https://celo-sepolia.blockscout.com', isMainnet: false,
  },
};

export function resolveNetwork(explicit?: string): Network {
  const name = String(explicit ?? process.env.CELO_NETWORK ?? 'mainnet').toLowerCase();
  if (name !== 'mainnet' && name !== 'testnet') {
    throw new LegoError('BAD_NETWORK', `network must be "mainnet" or "testnet", got ${JSON.stringify(name)}`);
  }
  return NETWORKS[name];
}

export function viemChain(net: Network) {
  return net.isMainnet ? celo : celoSepolia;
}

/** Known addresses. Wrong addresses cost money, so they live in one place. */
export const TOKENS: Record<NetworkName, Record<string, string>> = {
  mainnet: {
    USDC: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
    USDT: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
    cNGN: '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f',
    wARS: '0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D',
  },
  testnet: { USDC: '0x01C5C0122039549AD1493B8220cABEdD739BC44E' },
};

export const CONTRACTS: Record<NetworkName, Record<string, string | null>> = {
  mainnet: {
    identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
    reputationRegistry: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
    usdcFeeAdapter: '0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B',
  },
  testnet: {
    identityRegistry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
    reputationRegistry: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
    usdcFeeAdapter: null,
  },
};

/**
 * The hosted Celo facilitator, for a SELLER that charges for its own API.
 *
 * A seller points an x402 resource server here and authenticates with an `X-API-Key`
 * from https://x402.celo.org. A buyer does not: it signs a payment and the seller's
 * facilitator settles it, so `SdkX402Payer` never reads this. Declared once here so a
 * seller-side module can import it rather than hardcoding the host.
 */
export const X402_FACILITATOR: Record<NetworkName, string> = {
  mainnet: 'https://api.x402.celo.org',
  testnet: 'https://api.x402.sepolia.celo.org',
};

export function resolveToken(symbolOrAddress: string, net: Network): string {
  const value = String(symbolOrAddress ?? '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return value;
  // Symbols are not all upper-case (cNGN, wARS), so try exact, then upper, then a
  // case-insensitive scan before giving up.
  const tokens = TOKENS[net.name];
  const known = tokens[value] ?? tokens[value.toUpperCase()];
  if (known) return known;
  const caseInsensitive = Object.entries(tokens)
    .find(([symbol]) => symbol.toLowerCase() === value.toLowerCase());
  if (caseInsensitive) return caseInsensitive[1];
  throw new LegoError('UNKNOWN_TOKEN',
    `unknown token ${JSON.stringify(value)} on ${net.name}; pass a 0x address or one of ` +
    Object.keys(TOKENS[net.name]).join(', '));
}
