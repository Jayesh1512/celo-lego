import type { Network } from './network';

export interface AgentIdentity {
  agentId: string; owner: string; agentURI: string; agentWallet: string | null;
}

export interface AgentRegistryGateway {
  registryAddress(net: Network): string;
  identity(net: Network, agentId: bigint): Promise<AgentIdentity>;
  register(net: Network, agentURI: string): Promise<{ agentId: bigint; hash: string; owner: string; status: string }>;
}
