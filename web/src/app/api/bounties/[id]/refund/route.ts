import { fail, ok, readActor, readBody } from '@/lib/http';
import { AppError } from '@/lib/bounty/errors';
import { refundBounty } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/** Step 7: return the money to the buyer after a fail, an empty auction, or silence. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const actor = body.actor;
    const reason = String(body.reason ?? 'failed');
    if (reason !== 'failed' && reason !== 'no_bids' && reason !== 'silent') {
      throw new AppError('BAD_REASON', 'reason must be failed, no_bids or silent');
    }
    return ok(await refundBounty(id, reason, undefined, readActor(actor, 'buyer')));
  } catch (err) {
    return fail(err);
  }
}