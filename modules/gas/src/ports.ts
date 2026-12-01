import type { Network } from './network';

export interface FeeData {
  baseFeePerGas: bigint | null;
  maxPriorityFeePerGas: bigint | null;
  maxFeePerGas: bigint | null;
  gasPrice: bigint;
}

export interface FeeReader { fees(net: Network): Promise<FeeData>; }
