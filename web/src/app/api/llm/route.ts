import { fail, ok } from '@/lib/http';
import { describe, probe } from '@/lib/llm/provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The model wiring, without the key.
 *
 * GET reports which endpoint, which model and which environment variables produced
 * them. POST sends one real tiny request so whoever is setting the endpoint up can
 * see it answer. Both read the environment per request, so a redeploy is all it takes.
 *
 * The key is never returned, logged, or included in an error.
 */
export async function GET() {
  return ok({ llm: describe() });
}

export async function POST() {
  try {
    const result = await probe();
    return ok({ probe: result, llm: describe() });
  } catch (err) {
    return fail(err);
  }
}
