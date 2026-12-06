import { fail, ok, readActor, readBody } from '@/lib/http';
import { pickWinner } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/** Step 3: assign the winner — the buyer's pick, or the contract's weighted pick. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { agent, actor } = await readBody(req);
    return ok(await pickWinner(id, typeof agent === 'string' && agent ? agent : undefined, undefined, readActor(actor, 'buyer')));
  } catch (err) {
    return fail(err);
  }
}