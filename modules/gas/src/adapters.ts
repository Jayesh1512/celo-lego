import { createPublicClient, http } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { FeeData, FeeReader } from './ports';

export class ViemFeeReader implements FeeReader {
  async fees(net: Network): Promise<FeeData> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    try {
      const [fees, gasPrice, block] = await Promise.all([
        client.estimateFeesPerGas().catch(() => null),
        client.getGasPrice(),
        client.getBlock({ blockTag: 'latest' }).catch(() => null),
      ]);
      // estimateFeesPerGas returns max fees only; the base fee lives on the block.
      const eip1559 = fees && 'maxFeePerGas' in fees ? fees : null;
      return {
        baseFeePerGas: block?.baseFeePerGas ?? null,
        maxPriorityFeePerGas: eip1559?.maxPriorityFeePerGas ?? null,
        maxFeePerGas: eip1559?.maxFeePerGas ?? null,
        gasPrice: BigInt(gasPrice),
      };
    } catch (err) {
      throw new LegoError('RPC_FAILED', `fee lookup failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }
}
