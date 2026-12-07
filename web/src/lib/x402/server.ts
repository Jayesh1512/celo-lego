/**
 * The resource server that talks to the Celo facilitator.
 *
 * One instance per (network, facilitator host): the app can quote mainnet and testnet
 * in the same process without one host's supported kinds leaking into the other.
 * `HTTPFacilitatorClient` attaches `X-API-Key` to every facilitator call when the key
 * is set, which is what `/settle` needs. The buyer never sees that key.
 */
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import type { Network } from '../chain/network';
import { apiKey, facilitatorUrl } from './config';

const servers = new Map<string, x402ResourceServer>();

export function resourceServer(net: Network): x402ResourceServer {
  const url = facilitatorUrl(net);
  const cacheKey = `${net.chainId}|${url}`;
  const hit = servers.get(cacheKey);
  if (hit) return hit;

  const facilitator = new HTTPFacilitatorClient({
    url,
    timeoutMs: 30_000,
    createAuthHeaders: async () => {
      const key = apiKey();
      if (!key) return {};
      const headers = { 'X-API-Key': key };
      return { verify: headers, settle: headers, supported: headers };
    },
  });

  const server = new x402ResourceServer(facilitator)
    .register(`eip155:${net.chainId}`, new ExactEvmScheme());

  servers.set(cacheKey, server);
  return server;
}