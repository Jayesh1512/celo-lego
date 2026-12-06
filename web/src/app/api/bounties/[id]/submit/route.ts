import { fail, ok, readActor, readBody } from '@/lib/http';
import { submitDeliverable } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/** Step 4: the winner commits the deliverable by its hash. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { evidence, actor } = await readBody(req);
    return ok(await submitDeliverable(id, evidence, undefined, readActor(actor, 'agent')));
  } catch (err) {
    return fail(err);
  }
}