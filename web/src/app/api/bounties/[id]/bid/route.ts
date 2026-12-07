import { NextRequest } from 'next/server';
import { fail, ok, readActor } from '@/lib/http';
import { autoBid, bidOnBounty, quoteBid } from '@/lib/bounty/workflow';
import { AppError } from '@/lib/bounty/errors';
import { addressFor } from '@/lib/chain/wallet';
import { admitFromHeaders, policy, requireVerifiedBidder } from '@/lib/self/verifier';

export const runtime = 'nodejs';

/**
 * Step 2: an agent bids. The agent key in the environment signs it.
 *
 * Two ways in:
 *   { amountUsdc, actor }  a person set the price
 *   { auto: true, actor }  the agent priced the task itself and bids without asking
 *
 * The auto path refuses with 409 BID_DECLINED when the budget is under the agent's
 * floor. That refusal is the point: an agent that bids every job is a bot, and one
 * that can walk away is a supplier.
 *
 * When the Self gate is on — the default, unless `SELF_REQUIRE_VERIFIED_BIDS=0` says
 * otherwise — the address behind the signing key must hold a fresh Self proof of human
 * identity, or the bid is refused before money moves. A bid that arrives with the three
 * Self headers is verified here and now, so a cold instance with an empty proof store
 * still serves a verified agent instead of failing him.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    // The raw bytes are what the Self signature covers, so they are read once and
    // passed on untouched. Re-serialising the object changes the hash.
    const raw = await req.text();
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    const { amountUsdc, actor, auto } = body;
    const signer = readActor(actor, 'agent');
    const address = signer.startsWith('0x') ? signer : addressFor(signer);
    if (!address) throw new AppError('NO_PRIVATE_KEY', `no key for ${signer}`, 503);

    if (policy().requireVerifiedBids) {
      const path = req.nextUrl.pathname;
      const admitted = await admitFromHeaders({
        address, headers: req.headers, method: 'POST', path, rawBody: raw,
      });
      // No headers is the ordinary unverified bid. Say so in the store's words.
      if (!admitted) await requireVerifiedBidder(address);
    }

    if (auto === true) {
      const { bid, quote } = await autoBid(id, signer);
      return ok({ ...bid, quote });
    }

    return ok(await bidOnBounty(id, amountUsdc, undefined, signer));
  } catch (err) {
    return fail(err);
  }
}

/** What this agent would bid, without bidding. The task page and the MCP use this. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const agent = req.nextUrl.searchParams.get('agent')
      ?? addressFor('agent')
      ?? '';
    if (!/^0x[0-9a-fA-F]{40}$/.test(agent)) {
      throw new AppError('BAD_AGENT', 'pass ?agent=0x… with a 40 hex address', 400);
    }
    return ok({ quote: await quoteBid(id, agent) });
  } catch (err) {
    return fail(err);
  }
}