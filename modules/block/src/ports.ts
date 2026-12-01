/** What the domain needs from the chain. Implemented in adapters.ts. */
export interface BlockView {
  number: bigint;
  hash: string;
  timestamp: bigint;
  transactions: number;
  gasUsed: bigint;
  baseFeePerGas: bigint | null;
}

export interface BlockReader {
  getBlock(requested: string): Promise<BlockView>;
}
