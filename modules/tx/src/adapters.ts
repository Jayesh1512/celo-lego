import { createPublicClient, http } from 'viem';
import { celo } from 'viem/chains';
import { LegoError } from './errors';
import type { TxReader, TxView, TxReceiptView } from './ports';

export const RPC_URL = process.env.CELO_RPC_URL ?? 'https://forno.celo.org';

export class ViemTxReader implements TxReader {
  private readonly client = createPublicClient({ chain: celo, transport: http(RPC_URL) });

  async getTransaction(hash: string): Promise<TxView> {
    try {
      const tx = await this.client.getTransaction({ hash: hash as `0x${string}` });
      return {
        hash: tx.hash,
        from: tx.from,
        to: tx.to ?? null,
        value: tx.value,
        blockNumber: tx.blockNumber ?? null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/not be found|could not be found|TransactionNotFound/i.test(message)) {
        throw new LegoError('TX_NOT_FOUND', `no transaction with hash ${hash}`,
                            { retryable: false });
      }
      throw new LegoError('RPC_FAILED', `transaction lookup failed: ${message}`,
                          { retryable: true });
    }
  }

  async getReceipt(hash: string): Promise<TxReceiptView | null> {
    try {
      const receipt = await this.client.getTransactionReceipt({ hash: hash as `0x${string}` });
      return { status: receipt.status === 'success' ? 'success' : 'reverted' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A pending transaction has no receipt yet; that is data, not an error.
      if (/not be found|could not be found|TransactionReceiptNotFound|is not mined/i.test(message)) {
        return null;
      }
      throw new LegoError('RPC_FAILED', `receipt lookup failed: ${message}`, { retryable: true });
    }
  }
}
