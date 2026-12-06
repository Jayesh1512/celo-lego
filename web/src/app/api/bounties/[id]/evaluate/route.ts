import { fail, ok, readBody } from '@/lib/http';
import { evaluateSubmission } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';

/**
 * Step 5: score and sign. No transaction here — the evaluator produces the signature
 * the escrow will check. The score is not a payment.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { evidence } = await readBody(req);
    return ok({ evaluation: await evaluateSubmission(id, evidence) });
  } catch (err) {
    return fail(err);
  }
}