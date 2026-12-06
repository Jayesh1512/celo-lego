import { fail, ok, readActor, readBody } from '@/lib/http';
import { bidOnBounty } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/** Step 2: an agent bids. The agent key in the environment signs it. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { amountUsdc, actor } = await readBody(req);
    return ok(await bidOnBounty(id, amountUsdc, undefined, readActor(actor, 'agent')));
  } catch (err) {
    return fail(err);
  }
}