/** What the domain needs from the chain. */
export interface BalanceReader {
  getBalance(address: `0x${string}`): Promise<bigint>;
  getBlockNumber(): Promise<bigint>;
  checksum(address: string): string;
}
