import { formatEther } from 'viem';
import { UsageError } from './errors';
import type { TxReader } from './ports';
import { Logger } from './log';
import type { RunInput, RunOutput } from './wire';

export class TaskService {
  constructor(private readonly reader: TxReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const hash = String(payload.hash ?? '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      throw new UsageError('BAD_INPUT',
        `hash must be 0x followed by 64 hex characters, got ${JSON.stringify(hash)}`);
    }

    this.log.info('reading transaction', { hash });
    const tx = await this.reader.getTransaction(hash);
    const receipt = await this.reader.getReceipt(hash);

    return {
      hash: tx.hash,
      from: tx.from,
      to: tx.to,
      value: tx.value.toString(),
      valueCelo: formatEther(tx.value),
      blockNumber: tx.blockNumber === null ? null : Number(tx.blockNumber),
      status: receipt === null ? 'pending' : receipt.status,
    };
  }
}
