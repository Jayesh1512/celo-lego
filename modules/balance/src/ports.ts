import type { Network } from './network';

export interface BalanceReader {
  getBalance(net: Network, address: string): Promise<bigint>;
  getBlockNumber(net: Network): Promise<bigint>;
  checksum(address: string): string;
}
