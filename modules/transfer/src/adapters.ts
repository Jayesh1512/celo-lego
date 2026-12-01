import { createPublicClient, createWalletClient, http, parseEther, type Hex } from 'viem';
import { LegoError } from './errors';
import { viemChain, type Network } from './network';
import type { SentTx, TransferSender } from './ports';
import { accountFromEnv, withAttribution } from './wallet';

export class ViemTransferSender implements TransferSender {
  async send(net: Network, to: string, valueWei: bigint, feeCurrency?: string): Promise<SentTx> {
    const account = accountFromEnv();
    const chain = viemChain(net);
    const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });
    try {
      const hash = await wallet.sendTransaction({
        account, chain, to: to as `0x${string}`, value: valueWei,
        // Attribution suffix goes on every transaction; without it the hackathon
        // will not credit the activity, and it cannot be added afterwards.
        data: withAttribution('0x'),
        ...(feeCurrency ? { feeCurrency } as Record<string, unknown> : {}),
      } as never);
      return { hash, from: account.address };
    } catch (err) {
      throw new LegoError('SEND_FAILED', `could not send: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }

  async wait(net: Network, hash: string): Promise<string> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
    return receipt.status;
  }
}

export { parseEther };
