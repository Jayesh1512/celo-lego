import { formatEther } from 'viem';
import { UsageError } from './errors';
import type { BalanceReader } from './ports';
import { Logger } from './log';
import type { RunInput, RunOutput } from './wire';

export class TaskService {
  constructor(private readonly reader: BalanceReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const address = String(payload.address ?? '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw new UsageError('BAD_INPUT',
        `address must be 0x followed by 40 hex characters, got ${JSON.stringify(address)}`);
    }

    this.log.info('reading balance', { address });
    const [balance, blockNumber] = await Promise.all([
      this.reader.getBalance(address as `0x${string}`),
      this.reader.getBlockNumber(),
    ]);

    return {
      address: this.reader.checksum(address),
      wei: balance.toString(),
      celo: formatEther(balance),
      blockNumber: Number(blockNumber),
    };
  }
}
