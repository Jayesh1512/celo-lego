import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { X402Payer } from './ports';
import type { RunInput, RunOutput } from './wire';
import { SdkX402Payer } from './adapters';

export function buildService(log: Logger) { return new TaskService(new SdkX402Payer(), log); }

export class TaskService {
  constructor(private readonly payer: X402Payer, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const url = String(payload.url ?? '').trim();
    if (!/^https?:\/\//.test(url)) {
      throw new UsageError('BAD_INPUT', `url must be http(s), got ${JSON.stringify(url)}`);
    }
    this.log.info('calling x402 resource', { url, network: net.name });
    const result = await this.payer.fetchPaid(net, url, {
      method: payload.method, body: payload.body, maxAmountPerPayment: payload.maxAmountPerPayment,
    });
    this.log.info('x402 response', { status: result.status, paid: result.paid });
    return { url, ...result, network: net.name };
  }
}
