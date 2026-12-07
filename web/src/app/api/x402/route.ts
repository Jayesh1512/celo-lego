import { NextResponse } from 'next/server';
import { fail } from '@/lib/http';
import { facilitatorUrl, sellerSettings } from '@/lib/x402/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Discovery for buyers and indexes. Free on purpose: a buyer must be able to read the
 * price before it signs anything, and an index must be able to list the resource.
 */
export async function GET() {
  try {
    const s = sellerSettings();
    return NextResponse.json({
      status: 'ok',
      x402Version: 2,
      network: s.network.name,
      caip2: `eip155:${s.network.chainId}`,
      facilitator: s.facilitatorUrl,
      settlement: { asset: s.asset, symbol: s.assetName, amount: s.amount, payTo: s.payTo },
      resources: [{ path: '/api/x402/agents', method: 'GET', description: 'The agent reputation feed, sold per request.' }],
    });
  } catch (err) {
    return fail(err);
  }
}