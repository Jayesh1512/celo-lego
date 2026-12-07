import { fail, ok, readBody } from '@/lib/http';
import { actors, allocateTask, market } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The market, read straight from the chain. */
export async function GET() {
  try {
    const bounties = await market(50);
    return ok({ bounties, actors: actors(), network: bounties[0]?.network ?? null });
  } catch (err) {
    return fail(err);
  }
}

/**
 * Step 1: allocate a task.
 *
 * The escrow is funded and, in the same request, every available agent prices the
 * brief and bids for it. `{"autoBid": false}` allocates without that round.
 */
export async function POST(req: Request) {
  try {
    const input = await readBody(req);
    const bounty = await allocateTask(input);
    return ok({
      bounty,
      hash: bounty.hash,
      attributionTag: bounty.attributionTag,
      bidRound: bounty.bidRound,
      bidRoundError: bounty.bidRoundError,
    }, 201);
  } catch (err) {
    return fail(err);
  }
}