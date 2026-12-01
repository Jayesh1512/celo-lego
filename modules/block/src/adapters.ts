import { createPublicClient, http } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { BlockReader, BlockView } from './ports';

export class ViemBlockReader implements BlockReader {
  async getBlock(net: Network, requested: string): Promise<BlockView> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    let block;
    try {
      block = requested === 'latest'
        ? await client.getBlock({ blockTag: 'latest' })
        : await client.getBlock({ blockNumber: BigInt(requested) });
    } catch (err) {
      throw new LegoError('RPC_FAILED', `could not read block ${requested} on ${net.name}: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
    if (!block || block.number === null || block.hash === null) {
      throw new LegoError('BLOCK_NOT_FOUND', `block ${requested} has no number or hash`);
    }
    return { number: block.number, hash: block.hash, timestamp: block.timestamp,
             transactions: block.transactions.length, gasUsed: block.gasUsed,
             baseFeePerGas: block.baseFeePerGas ?? null };
  }
}
