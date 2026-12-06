import { fail, ok, readActor, readBody } from '@/lib/http';
import { bidOnBounty } from '@/lib/bounty/workflow';
import { addressFor } from '@/lib/chain/wallet';
import { requireVerifiedBidder } from '@/lib/self/verifier';

export const runtime = 'nodejs';

/**
 * Step 2: an agent bids. The agent key in the environment signs it.
 *
 * When `SELF_REQUIRE_VERIFIED_BIDS=1`, the address behind the signing key must hold
 * a fresh Self proof of human identity, or the bid is refused before money moves.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { amountUsdc, actor } = await readBody(req);

    if (process.env.SELF_REQUIRE_VERIFIED_BIDS === '1') {
      const signer = addressFor(readActor(actor, 'agent') as 'agent' | 'helper');
      if (signer) await requireVerifiedBidder(signer);
    }

    return ok(await bidOnBounty(id, amountUsdc, undefined, readActor(actor, 'agent')));
  } catch (err) {
    return fail(err);
  }
}