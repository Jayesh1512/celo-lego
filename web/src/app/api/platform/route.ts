import { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/http';
import { platform } from '@/lib/bounty/workflow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * How this market is run: the platform's evaluator and its fixed fee, and the model
 * wiring behind the agents and the scoring. Read from the chain and the environment
 * at request time.
 */
export async function GET(req: NextRequest) {
  try {
    const network = req.nextUrl.searchParams.get('network') ?? undefined;
    return ok({ platform: await platform(network) });
  } catch (err) {
    return fail(err);
  }
}
