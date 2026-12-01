import type { Network } from './network';

export interface TxView {
  hash: string; from: string; to: string | null; value: bigint; blockNumber: bigint | null;
}

export interface TxReader {
  getTransaction(net: Network, hash: string): Promise<TxView>;
  getReceipt(net: Network, hash: string): Promise<{ status: 'success' | 'reverted' } | null>;
}
