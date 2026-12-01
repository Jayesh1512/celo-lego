import { createPublicClient, http } from 'viem';
import { celo } from 'viem/chains';
import { LegoError } from './errors';
import type { BlockReader, BlockView } from './ports';

export const RPC_URL = process.env.CELO_RPC_URL ?? 'https://forno.celo.org';

export class ViemBlockReader implements BlockReader {
  private readonly client = createPublicClient({ chain: celo, transport: http(RPC_URL) });

  async getBlock(requested: string): Promise<BlockView> {
    let block;
    try {
      block = requested === 'latest'
        ? await this.client.getBlock({ blockTag: 'latest' })
        : await this.client.getBlock({ blockNumber: BigInt(requested) });
    } catch (err) {
      throw new LegoError('RPC_FAILED', `could not read block ${requested}: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
    if (!block || block.number === null || block.hash === null) {
      throw new LegoError('BLOCK_NOT_FOUND', `block ${requested} has no number or hash`,
                          { retryable: false });
    }
    return {
      number: block.number,
      hash: block.hash,
      timestamp: block.timestamp,
      transactions: block.transactions.length,
      gasUsed: block.gasUsed,
      baseFeePerGas: block.baseFeePerGas ?? null,
    };
  }
}
