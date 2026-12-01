import type { Network } from './network';

export interface SentTx { hash: string; from: string; }

export interface TransferSender {
  send(net: Network, to: string, valueWei: bigint, feeCurrency?: string): Promise<SentTx>;
  wait(net: Network, hash: string): Promise<string>;
}
