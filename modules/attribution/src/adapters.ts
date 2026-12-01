import { createPublicClient, http } from 'viem';
import { verifyTx } from '@celo/attribution-tags';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { TagDecoder } from './ports';

export class ViemTagDecoder implements TagDecoder {
  async decode(net: Network, hash: string) {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    try {
      const found = await verifyTx({ client, hash: hash as `0x${string}` });
      if (!found) return null;
      return { codes: found.codes ?? [], schemaId: found.schemaId ?? null };
    } catch (err) {
      throw new LegoError('RPC_FAILED', `could not read transaction ${hash}: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }
}
