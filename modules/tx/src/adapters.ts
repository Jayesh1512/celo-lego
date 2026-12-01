import { createPublicClient, http, type Hex } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { TxReader, TxView } from './ports';

export class ViemTxReader implements TxReader {
  private client(net: Network) {
    return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
  }

  async getTransaction(net: Network, hash: string): Promise<TxView> {
    try {
      const tx = await this.client(net).getTransaction({ hash: hash as Hex });
      return { hash: tx.hash, from: tx.from, to: tx.to ?? null, value: tx.value,
               blockNumber: tx.blockNumber ?? null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/not be found|could not be found|TransactionNotFound/i.test(message)) {
        throw new LegoError('TX_NOT_FOUND', `no transaction ${hash} on ${net.name}`);
      }
      throw new LegoError('RPC_FAILED', `transaction lookup failed: ${message}`, { retryable: true });
    }
  }

  async getReceipt(net: Network, hash: string) {
    try {
      const receipt = await this.client(net).getTransactionReceipt({ hash: hash as Hex });
      return { status: receipt.status === 'success' ? 'success' as const : 'reverted' as const };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/not be found|could not be found|TransactionReceiptNotFound|is not mined/i.test(message)) {
        return null;
      }
      throw new LegoError('RPC_FAILED', `receipt lookup failed: ${message}`, { retryable: true });
    }
  }
}
