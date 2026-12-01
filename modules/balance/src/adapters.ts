import { createPublicClient, http, getAddress } from 'viem';
import { celo } from 'viem/chains';
import { LegoError } from './errors';

export const RPC_URL = process.env.CELO_RPC_URL ?? 'https://forno.celo.org';

export class ViemBalanceReader {
  private readonly client = createPublicClient({ chain: celo, transport: http(RPC_URL) });

  checksum(address: string): string {
    return getAddress(address);
  }

  async getBalance(address: `0x${string}`): Promise<bigint> {
    try {
      return await this.client.getBalance({ address });
    } catch (err) {
      throw new LegoError('RPC_FAILED', `balance lookup failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }

  async getBlockNumber(): Promise<bigint> {
    try {
      return BigInt(await this.client.getBlockNumber());
    } catch (err) {
      throw new LegoError('RPC_FAILED', `block number lookup failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }
}
