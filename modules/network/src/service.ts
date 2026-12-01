import { ViemChainReader } from './adapters';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { ChainReader } from './ports';
import type { RunInput, RunOutput } from './wire';

export function buildService(log: Logger) { return new TaskService(new ViemChainReader(), log); }

export class TaskService {
  constructor(private readonly reader: ChainReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    this.log.info('reading network', { network: net.name });
    const latest = await this.reader.blockNumber(net);
    return { name: net.name, caip2: net.caip2, chainId: net.chainId, rpcUrl: net.rpcUrl,
             explorer: net.explorer, isMainnet: net.isMainnet, latestBlock: Number(latest) };
  }
}
