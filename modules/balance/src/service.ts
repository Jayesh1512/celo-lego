import { formatEther } from 'viem';
import { ViemBalanceReader } from './adapters';
import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { BalanceReader } from './ports';
import type { RunInput, RunOutput } from './wire';

export function buildService(log: Logger) { return new TaskService(new ViemBalanceReader(), log); }

export class TaskService {
  constructor(private readonly reader: BalanceReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const address = String(payload.address ?? '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw new UsageError('BAD_INPUT', `address must be 0x + 40 hex, got ${JSON.stringify(address)}`);
    }
    this.log.info('reading balance', { address, network: net.name });
    const [balance, blockNumber] = await Promise.all([
      this.reader.getBalance(net, address), this.reader.getBlockNumber(net),
    ]);
    return { address: this.reader.checksum(address), wei: balance.toString(),
             celo: formatEther(balance), blockNumber: Number(blockNumber), network: net.name };
  }
}
