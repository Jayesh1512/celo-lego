import type { Network } from './network';

export interface PaidResponse {
  status: number; paid: boolean; contentType: string | null; body: string;
}

export interface X402Payer {
  fetchPaid(net: Network, url: string,
            init: { method?: string; body?: string; maxAmountPerPayment?: string }): Promise<PaidResponse>;
}
