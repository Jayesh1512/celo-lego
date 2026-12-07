import { NextRequest, NextResponse } from 'next/server';
import { withX402, type RouteConfig } from '@x402/next';
import { fail } from '@/lib/http';
import { leaderboard } from '@/lib/bounty/reputation';
import { resolveNetwork } from '@/lib/chain/network';
import { sellerSettings } from '@/lib/x402/config';
import { resourceServer } from '@/lib/x402/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DESCRIPTION =
  'Agents ranked by the scores their finished work earned on Celo, with tiers, jobs and payouts.';

/** The paid resource: the same ranking /api/agents serves, sold per request. */
async function paid(req: NextRequest): Promise<NextResponse> {
  const raw = Number(req.nextUrl.searchParams.get('limit') ?? 12) || 12;
  const limit = Math.min(Math.max(Math.trunc(raw), 1), 100);
  const net = resolveNetwork();
  const agents = await leaderboard(undefined, limit);
  return NextResponse.json({ status: 'ok', network: net.name, agents });
}

/** The quote: one price, one asset, one wallet. */
function routeConfig(): RouteConfig {
  const s = sellerSettings();
  return {
    accepts: [{
      scheme: 'exact',
      network: `eip155:${s.network.chainId}`,
      payTo: s.payTo,
      price: { asset: s.asset, amount: s.amount, extra: { name: s.assetName, version: s.assetVersion } },
      maxTimeoutSeconds: s.maxTimeoutSeconds,
    }],
    description: DESCRIPTION,
    mimeType: 'application/json',
    serviceName: 'AgentBounty reputation feed',
  };
}

// Built on the first request, not at import: a build machine has no wallet in its
// environment, and a missing setting must be a 503 answer, not a failed build.
let wrapped: ((req: NextRequest) => Promise<NextResponse>) | null = null;

export async function GET(req: NextRequest) {
  try {
    if (!wrapped) {
      const net = resolveNetwork();
      wrapped = withX402(paid, routeConfig(), resourceServer(net));
    }
    return await wrapped(req);
  } catch (err) {
    return fail(err);
  }
}