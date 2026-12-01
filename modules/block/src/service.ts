/** The domain: one class, one method per op. Spec: lego CONVENTIONS section 7. */
import { UsageError } from './errors';
import type { BlockReader } from './ports';
import { Logger } from './log';
import type { RunInput, RunOutput } from './wire';

export class TaskService {
  constructor(private readonly reader: BlockReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const requested = String(payload.number ?? 'latest');

    if (requested !== 'latest' && !/^\d+$/.test(requested)) {
      throw new UsageError('BAD_INPUT',
        `number must be a decimal block number or "latest", got ${JSON.stringify(requested)}`);
    }

    this.log.info('reading block', { requested });
    const block = await this.reader.getBlock(requested);

    return {
      number: Number(block.number),
      hash: block.hash,
      timestamp: Number(block.timestamp),
      transactions: block.transactions,
      gasUsed: block.gasUsed.toString(),
      baseFeePerGas: block.baseFeePerGas === null ? null : block.baseFeePerGas.toString(),
    };
  }
}
