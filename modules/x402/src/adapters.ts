import { LegoError } from './errors';
import type { Network } from './network';
import type { PaidResponse, X402Payer } from './ports';
import { accountFromEnv } from './wallet';

const PAYMENT_RESPONSE = 'x-payment-response';

export class SdkX402Payer implements X402Payer {
  async fetchPaid(net: Network, url: string,
                  init: { method?: string; body?: string; maxAmountPerPayment?: string }): Promise<PaidResponse> {
    const account = accountFromEnv();
    let mods: { fetch: any; evm: any };
    try {
      mods = { fetch: await import('@x402/fetch'), evm: await import('@x402/evm/exact/client') };
    } catch (err) {
      throw new LegoError('X402_SDK_MISSING',
        `could not load the x402 client: ${err instanceof Error ? err.message : String(err)}`);
    }

    const client = new mods.fetch.x402Client();
    client.setSpendControls({
      ...(init.maxAmountPerPayment ? { maxAmountPerPayment: init.maxAmountPerPayment } : {}),
    });
    client.register('eip155:*', new mods.evm.ExactEvmScheme(account, { rpcUrl: net.rpcUrl }));

    const payFetch = mods.fetch.wrapFetchWithPayment(fetch, client);
    try {
      const response = await payFetch(url, {
        method: init.method ?? 'GET',
        ...(init.body ? { body: init.body } : {}),
      });
      const body = (await response.text()).slice(0, 8000);
      return {
        status: response.status,
        paid: response.headers.has(PAYMENT_RESPONSE),
        contentType: response.headers.get('content-type'),
        body,
      };
    } catch (err) {
      throw new LegoError('X402_FAILED', `paid request failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: true });
    }
  }
}
