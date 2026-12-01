import { createPublicClient, createWalletClient, encodeFunctionData, http,
         parseEventLogs, type Hex } from 'viem';
import { LegoError } from './errors';
import { CONTRACTS, viemChain, type Network } from './network';
import type { AgentIdentity, AgentRegistryGateway } from './ports';
import { accountFromEnv, withAttribution } from './wallet';

export const identityAbi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable',
    inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'tokenURI', stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'agentWallet', stateMutability: 'view',
    inputs: [{ name: 'agentId', type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'event', name: 'Registered',
    inputs: [{ name: 'agentId', type: 'uint256', indexed: true },
             { name: 'agentURI', type: 'string' },
             { name: 'owner', type: 'address', indexed: true }] },
] as const;

export class ViemAgentRegistry implements AgentRegistryGateway {
  registryAddress(net: Network): string {
    const address = CONTRACTS[net.name].identityRegistry;
    if (!address) throw new LegoError('NO_REGISTRY', `no ERC-8004 registry known on ${net.name}`);
    return address;
  }

  private read(net: Network) {
    return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
  }

  async identity(net: Network, agentId: bigint): Promise<AgentIdentity> {
    const client = this.read(net);
    const registry = this.registryAddress(net) as Hex;
    try {
      const [owner, uri] = await Promise.all([
        client.readContract({ address: registry, abi: identityAbi, functionName: 'ownerOf', args: [agentId] }),
        client.readContract({ address: registry, abi: identityAbi, functionName: 'tokenURI', args: [agentId] }),
      ]);
      let wallet: string | null = null;
      try {
        wallet = await client.readContract({ address: registry, abi: identityAbi,
                                             functionName: 'agentWallet', args: [agentId] }) as string;
      } catch { wallet = null; }
      return { agentId: agentId.toString(), owner: String(owner), agentURI: String(uri), agentWallet: wallet };
    } catch (err) {
      throw new LegoError('AGENT_NOT_FOUND', `no agent ${agentId} on ${net.name}: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }

  async register(net: Network, agentURI: string) {
    const account = accountFromEnv();
    const chain = viemChain(net);
    const publicClient = this.read(net);
    const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });
    const registry = this.registryAddress(net) as Hex;

    try {
      // Simulate first: a revert here is free, a revert on-chain costs gas.
      await publicClient.simulateContract({
        account, address: registry, abi: identityAbi, functionName: 'register', args: [agentURI],
      });
      // Encode ourselves rather than reading `request.data` (viem's simulated request
      // does not carry it) so the attribution suffix can be appended to known calldata.
      const callData = encodeFunctionData({
        abi: identityAbi, functionName: 'register', args: [agentURI],
      });
      const hash = await wallet.sendTransaction({
        account, chain, to: registry, data: withAttribution(callData),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const [registered] = parseEventLogs({ abi: identityAbi, eventName: 'Registered', logs: receipt.logs });
      if (!registered) {
        throw new LegoError('NO_AGENT_ID', 'registration mined but no Registered event was found');
      }
      return { agentId: registered.args.agentId as bigint, hash, owner: account.address, status: receipt.status };
    } catch (err) {
      if (err instanceof LegoError) throw err;
      throw new LegoError('REGISTER_FAILED', `registration failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }
}
