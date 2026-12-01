import type { Network } from './network';

export interface TokenInfo {
  address: string; name: string; symbol: string; decimals: number;
}

export interface TokenGateway {
  info(net: Network, token: string): Promise<TokenInfo>;
  balance(net: Network, token: string, owner: string): Promise<bigint>;
  send(net: Network, token: string, to: string, amountRaw: bigint): Promise<string>;
  approve(net: Network, token: string, spender: string, amountRaw: bigint): Promise<string>;
  wait(net: Network, hash: string): Promise<string>;
}
