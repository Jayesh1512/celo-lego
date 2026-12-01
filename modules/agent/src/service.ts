import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { AgentRegistryGateway } from './ports';
import type { RegisterInput, RegisterOutput, RunInput, RunOutput } from './wire';
import { ViemAgentRegistry } from './adapters';
import { attributionCode } from './wallet';

export function buildService(log: Logger) { return new TaskService(new ViemAgentRegistry(), log); }

export class TaskService {
  constructor(private readonly registry: AgentRegistryGateway, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    if (!/^\d+$/.test(String(payload.agentId ?? ''))) {
      throw new UsageError('BAD_INPUT', `agentId must be a decimal string, got ${JSON.stringify(payload.agentId)}`);
    }
    const agentId = BigInt(String(payload.agentId));
    this.log.info('reading agent identity', { agentId: agentId.toString(), network: net.name });
    const identity = await this.registry.identity(net, agentId);
    return { ...identity, network: net.name, registry: this.registry.registryAddress(net) };
  }

  async register(payload: RegisterInput): Promise<RegisterOutput> {
    const net = resolveNetwork(payload.network);
    const agentURI = String(payload.agentURI ?? '').trim();
    if (!/^https?:\/\/|^ipfs:\/\/|^data:/.test(agentURI)) {
      throw new UsageError('BAD_INPUT', `agentURI must be an https, ipfs or data: URI, got ${JSON.stringify(agentURI)}`);
    }
    this.log.info('registering agent', { network: net.name, agentURI });
    const result = await this.registry.register(net, agentURI);
    return { agentId: result.agentId.toString(), hash: result.hash, owner: result.owner,
             network: net.name, explorerUrl: `${net.explorer}/tx/${result.hash}`,
             attributionTag: attributionCode(), status: result.status };
  }
}
