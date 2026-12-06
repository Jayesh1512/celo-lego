import { fail, ok } from '@/lib/http';
import { getBounty } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return ok({ bounty: await getBounty(id) });
  } catch (err) {
    return fail(err);
  }
}