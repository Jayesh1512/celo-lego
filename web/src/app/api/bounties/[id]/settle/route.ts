import { fail, ok, readActor, readBody } from '@/lib/http';
import { settleSigned } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/** Step 6: hand the signed score to the escrow. It pays on a pass, refunds on a fail. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const actor = body.actor;
    return ok(await settleSigned(id, {
      score: body.score, nonce: body.nonce, deadline: body.deadline, signature: body.signature,
    }, undefined, readActor(actor, 'buyer')));
  } catch (err) {
    return fail(err);
  }
}