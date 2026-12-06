import { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/http';
import { agentProfile } from '@/lib/bounty/reputation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One agent: reputation, earnings and every scored job behind the number. */
export async function GET(
  req: NextRequest, ctx: { params: Promise<{ address: string }> },
) {
  try {
    const { address } = await ctx.params;
    const network = req.nextUrl.searchParams.get('network') ?? undefined;
    return ok({ agent: await agentProfile(decodeURIComponent(address), network) });
  } catch (err) {
    return fail(err);
  }
}