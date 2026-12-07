/**
 * x402 seller settings: who gets paid, how much, and through which facilitator.
 *
 * The app is the SELLER here. It quotes a price, and on the retry it asks the Celo
 * facilitator to verify and settle the buyer's signed authorisation. Settlement moves
 * USDC payer -> payTo inside the token contract, so this app never holds a buyer's
 * funds: receiving needs no key and no gas.
 *
 * Only `/settle` is key-gated. `/verify` and `/supported` are open, so a missing
 * `X402_API_KEY` shows up at the first settlement, not at the first request.
 */
import { AppError } from '../bounty/errors';
import { resolveNetwork, tokenAddress, type Network } from '../chain/network';

/** The two hosts are not interchangeable: the dashboard is not the payment API. */
const MAINNET_FACILITATOR = 'https://api.x402.celo.org';
const TESTNET_FACILITATOR = 'https://api.x402.sepolia.celo.org';

export const X402_VERSION = 2;

export interface SellerSettings {
  network: Network;
  facilitatorUrl: string;
  apiKey: string | null;
  payTo: string;
  asset: string;
  amount: string;
  assetName: string;
  assetVersion: string;
  maxTimeoutSeconds: number;
}

/** The Celo facilitator for a network, or the override a private one needs. */
export function facilitatorUrl(net: Network): string {
  const override = (process.env.X402_FACILITATOR_URL ?? '').trim();
  const url = override || (net.isMainnet ? MAINNET_FACILITATOR : TESTNET_FACILITATOR);
  return url.replace(/\/+$/, '');
}

/** The key from https://x402.celo.org. Absent is legal until the first settlement. */
export function apiKey(): string | null {
  const key = (process.env.X402_API_KEY ?? '').trim();
  return key || null;
}

/**
 * Everything a route needs to quote a price.
 *
 * `payTo` defaults to the market's own evaluator wallet, so a deployment that already
 * names a wallet does not need a second setting. The price is atomic units: USDC has
 * six decimals, so 10000 is 0.01 USDC.
 */
export function sellerSettings(net: Network = resolveNetwork()): SellerSettings {
  const payTo = (process.env.X402_PAY_TO ?? process.env.BOUNTY_EVALUATOR ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) {
    throw new AppError('X402_NO_PAY_TO',
      'set X402_PAY_TO (or BOUNTY_EVALUATOR) to the wallet that receives x402 payments', 503);
  }
  if (/^0x0{40}$/.test(payTo)) {
    throw new AppError('X402_NO_PAY_TO', 'X402_PAY_TO is the zero address, so no payment could arrive', 503);
  }

  const amount = (process.env.X402_PRICE_ATOMIC ?? '10000').trim();
  if (!/^\d{1,30}$/.test(amount) || amount === '0') {
    throw new AppError('X402_BAD_PRICE',
      'X402_PRICE_ATOMIC must be a positive integer in atomic token units (10000 = 0.01 USDC)', 503);
  }

  const maxTimeoutSeconds = Number(process.env.X402_MAX_TIMEOUT_SECONDS ?? 300);
  if (!Number.isInteger(maxTimeoutSeconds) || maxTimeoutSeconds < 1 || maxTimeoutSeconds > 3600) {
    throw new AppError('X402_BAD_TIMEOUT',
      'X402_MAX_TIMEOUT_SECONDS must be an integer from 1 to 3600', 503);
  }

  // The EIP-712 domain of the token, not its symbol. Getting this wrong makes every
  // signature fail verification, so it is a setting rather than a guess.
  const assetName = (process.env.X402_ASSET_NAME ?? 'USDC').trim();
  const assetVersion = (process.env.X402_ASSET_VERSION ?? '2').trim();

  return {
    network: net,
    facilitatorUrl: facilitatorUrl(net),
    apiKey: apiKey(),
    payTo,
    asset: tokenAddress(net),
    amount,
    assetName,
    assetVersion,
    maxTimeoutSeconds,
  };
}