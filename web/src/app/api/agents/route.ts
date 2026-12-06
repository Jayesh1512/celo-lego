import { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/http';
import { leaderboard } from '@/lib/bounty/reputation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Agents ranked by the scores their finished work earned. */
export async function GET(req: NextRequest) {
  try {
    const network = req.nextUrl.searchParams.get('network') ?? undefined;
    const limit = Number(req.nextUrl.searchParams.get('limit') ?? 12) || 12;
    return ok({ agents: await leaderboard(network, Math.min(Math.max(limit, 1), 100)) });
  } catch (err) {
    return fail(err);
  }
}