import { toDataSuffix } from '@celo/attribution-tags';
import { ViemTagDecoder } from './adapters';
import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { TagDecoder } from './ports';
import type { RunInput, RunOutput, VerifyInput, VerifyOutput } from './wire';

export function buildService(log: Logger) { return new TaskService(new ViemTagDecoder(), log); }

export class TaskService {
  constructor(private readonly decoder: TagDecoder, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const code = String(payload.code ?? '').trim();
    if (!/^[a-z0-9_]{1,32}$/.test(code)) {
      throw new UsageError('BAD_INPUT', `code must match [a-z0-9_]{1,32}, got ${JSON.stringify(code)}`);
    }
    const suffix = toDataSuffix(code);
    return { code, suffix, bytes: (suffix.length - 2) / 2 };
  }

  async verify(payload: VerifyInput): Promise<VerifyOutput> {
    const net = resolveNetwork(payload.network);
    const hash = String(payload.hash ?? '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      throw new UsageError('BAD_INPUT', `hash must be 0x + 64 hex, got ${JSON.stringify(hash)}`);
    }
    this.log.info('verifying attribution', { hash, network: net.name });
    const found = await this.decoder.decode(net, hash);
    return { hash, tagged: found !== null && found.codes.length > 0,
             codes: found?.codes ?? [], schemaId: found?.schemaId ?? null };
  }
}
