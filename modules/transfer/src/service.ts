import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { TransferSender } from './ports';
import type { RunInput, RunOutput } from './wire';
import { ViemTransferSender, parseEther } from './adapters';
import { attributionCode } from './wallet';

export function buildService(log: Logger) { return new TaskService(new ViemTransferSender(), log); }

export class TaskService {
  constructor(private readonly sender: TransferSender, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const to = String(payload.to ?? '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) {
      throw new UsageError('BAD_INPUT', `to must be a 0x address, got ${JSON.stringify(to)}`);
    }
    let valueWei: bigint;
    try {
      valueWei = parseEther(String(payload.amountCelo ?? ''));
    } catch {
      throw new UsageError('BAD_INPUT', `amountCelo must be a decimal string, got ${JSON.stringify(payload.amountCelo)}`);
    }
    if (valueWei <= 0n) throw new UsageError('BAD_INPUT', 'amountCelo must be greater than zero');

    this.log.info('sending CELO', { network: net.name, to, wei: valueWei.toString() });
    const sent = await this.sender.send(net, to, valueWei, payload.feeCurrency);
    const status = await this.sender.wait(net, sent.hash);

    return {
      hash: sent.hash, from: sent.from, to,
      amountWei: valueWei.toString(), amountCelo: payload.amountCelo ?? '',
      network: net.name, explorerUrl: `${net.explorer}/tx/${sent.hash}`,
      attributionTag: attributionCode(), status,
    };
  }
}
