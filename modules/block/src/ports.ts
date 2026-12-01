import type { Network } from './network';

export interface BlockView {
  number: bigint; hash: string; timestamp: bigint; transactions: number;
  gasUsed: bigint; baseFeePerGas: bigint | null;
}

export interface BlockReader { getBlock(net: Network, requested: string): Promise<BlockView>; }
