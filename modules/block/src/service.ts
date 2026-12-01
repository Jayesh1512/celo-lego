import { ViemBlockReader } from './adapters';
import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { BlockReader } from './ports';
import type { RunInput, RunOutput } from './wire';

export function buildService(log: Logger) { return new TaskService(new ViemBlockReader(), log); }

export class TaskService {
  constructor(private readonly reader: BlockReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const requested = String(payload.number ?? 'latest');
    if (requested !== 'latest' && !/^\d+$/.test(requested)) {
      throw new UsageError('BAD_INPUT',
        `number must be a decimal block number or latest, got ${JSON.stringify(requested)}`);
    }
    this.log.info('reading block', { requested, network: net.name });
    const block = await this.reader.getBlock(net, requested);
    return { number: Number(block.number), hash: block.hash, timestamp: Number(block.timestamp),
             transactions: block.transactions, gasUsed: block.gasUsed.toString(),
             baseFeePerGas: block.baseFeePerGas === null ? null : block.baseFeePerGas.toString(),
             network: net.name };
  }
}
