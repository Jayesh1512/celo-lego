import { createPublicClient, http, getAddress, type Hex } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { BalanceReader } from './ports';

export class ViemBalanceReader implements BalanceReader {
  checksum(address: string): string { return getAddress(address); }

  private client(net: Network) {
    return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
  }

  async getBalance(net: Network, address: string): Promise<bigint> {
    try {
      return await this.client(net).getBalance({ address: address as Hex });
    } catch (err) {
      throw new LegoError('RPC_FAILED', `balance lookup failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }

  async getBlockNumber(net: Network): Promise<bigint> {
    return BigInt(await this.client(net).getBlockNumber());
  }
}
