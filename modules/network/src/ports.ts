import type { Network } from './network';

export interface ChainReader { blockNumber(net: Network): Promise<bigint>; }
