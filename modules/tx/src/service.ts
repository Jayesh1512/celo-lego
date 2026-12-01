import { formatEther } from 'viem';
import { ViemTxReader } from './adapters';
import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { TxReader } from './ports';
import type { RunInput, RunOutput } from './wire';

export function buildService(log: Logger) { return new TaskService(new ViemTxReader(), log); }

export class TaskService {
  constructor(private readonly reader: TxReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const hash = String(payload.hash ?? '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      throw new UsageError('BAD_INPUT', `hash must be 0x + 64 hex, got ${JSON.stringify(hash)}`);
    }
    this.log.info('reading transaction', { hash, network: net.name });
    const tx = await this.reader.getTransaction(net, hash);
    const receipt = await this.reader.getReceipt(net, hash);
    return { hash: tx.hash, from: tx.from, to: tx.to, value: tx.value.toString(),
             valueCelo: formatEther(tx.value),
             blockNumber: tx.blockNumber === null ? null : Number(tx.blockNumber),
             status: receipt === null ? 'pending' : receipt.status, network: net.name };
  }
}
