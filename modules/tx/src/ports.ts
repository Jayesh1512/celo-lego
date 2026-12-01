/** What the domain needs from the chain. */
export interface TxView {
  hash: string;
  from: string;
  to: string | null;
  value: bigint;
  blockNumber: bigint | null;
}

export interface TxReceiptView {
  status: 'success' | 'reverted';
}

export interface TxReader {
  getTransaction(hash: string): Promise<TxView>;
  /** null when the transaction is not mined yet. */
  getReceipt(hash: string): Promise<TxReceiptView | null>;
}
