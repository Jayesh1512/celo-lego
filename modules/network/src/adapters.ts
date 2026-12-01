import { createPublicClient, http } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { ChainReader } from './ports';

export class ViemChainReader implements ChainReader {
  async blockNumber(net: Network): Promise<bigint> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    try {
      return BigInt(await client.getBlockNumber());
    } catch (err) {
      throw new LegoError('RPC_FAILED', `could not read ${net.name} block number: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }
}
