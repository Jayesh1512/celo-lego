import { createPublicClient, createWalletClient, encodeFunctionData, http, parseUnits,
         type Hex } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { TokenGateway, TokenInfo } from './ports';
import { accountFromEnv, withAttribution } from './wallet';

const erc20 = [
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable',
    inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable',
    inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
] as const;

export class ViemTokenGateway implements TokenGateway {
  private read(net: Network) {
    return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
  }

  private write(net: Network) {
    const account = accountFromEnv();
    const chain = viemChain(net);
    return { account, chain, wallet: createWalletClient({ account, chain, transport: http(net.rpcUrl) }) };
  }

  async info(net: Network, token: string): Promise<TokenInfo> {
    const client = this.read(net);
    try {
      const [name, symbol, decimals] = await Promise.all([
        client.readContract({ address: token as Hex, abi: erc20, functionName: 'name' }),
        client.readContract({ address: token as Hex, abi: erc20, functionName: 'symbol' }),
        client.readContract({ address: token as Hex, abi: erc20, functionName: 'decimals' }),
      ]);
      return { address: token, name: String(name), symbol: String(symbol), decimals: Number(decimals) };
    } catch (err) {
      throw new LegoError('NOT_AN_ERC20', `could not read token ${token}: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }

  async balance(net: Network, token: string, owner: string): Promise<bigint> {
    return BigInt(await this.read(net).readContract({
      address: token as Hex, abi: erc20, functionName: 'balanceOf',
      args: [owner as Hex] }));
  }

  private async sendTx(net: Network, token: string, data: Hex): Promise<string> {
    const { account, chain, wallet } = this.write(net);
    try {
      return await wallet.sendTransaction({
        account, chain, to: token as Hex, data: withAttribution(data),
      });
    } catch (err) {
      throw new LegoError('SEND_FAILED', `transaction failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }

  async send(net: Network, token: string, to: string, amountRaw: bigint): Promise<string> {
    return this.sendTx(net, token, encodeFunctionData({
      abi: erc20, functionName: 'transfer', args: [to as Hex, amountRaw] }));
  }

  async approve(net: Network, token: string, spender: string, amountRaw: bigint): Promise<string> {
    return this.sendTx(net, token, encodeFunctionData({
      abi: erc20, functionName: 'approve', args: [spender as Hex, amountRaw] }));
  }

  async wait(net: Network, hash: string): Promise<string> {
    const receipt = await this.read(net).waitForTransactionReceipt({ hash: hash as Hex });
    return receipt.status;
  }
}

export { parseUnits };
