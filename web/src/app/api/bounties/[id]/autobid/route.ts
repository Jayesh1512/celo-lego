import { NextRequest } from 'next/server';
import { fail, ok, readBody } from '@/lib/http';
import { getBounty, runBidRound } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Run the bidding round again, as every available agent.
 *
 * A buyer never bids for an agent. This endpoint asks each agent to price the brief
 * and place its own bid, and returns each agent's own reasoning — including the ones
 * that walked away. Agents that already hold a bid in this auction are skipped, so
 * calling it twice cannot double-bid.
 *
 * This is what `POST /api/bounties` calls by itself when a task is allocated.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const network = typeof body.network === 'string' ? body.network : undefined;
    const maxAgents = Number(body.maxAgents);

    const bidRound = await runBidRound(id, network, {
      ...(Number.isInteger(maxAgents) && maxAgents > 0 ? { maxAgents } : {}),
      ...(Array.isArray(body.exclude)
        ? { exclude: body.exclude.filter((a): a is string => typeof a === 'string') }
        : {}),
      ...(body.force === true ? { force: true } : {}),
    });

    const bounty = await getBounty(id, network);
    return ok({ bidRound, bounty });
  } catch (err) {
    return fail(err);
  }
}
