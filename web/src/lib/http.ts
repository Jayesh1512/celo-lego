/** One JSON shape for every API answer, so the pages never guess. */
import { NextResponse } from 'next/server';
import { asAppError } from './bounty/errors';

export function ok(data: Record<string, unknown>, status = 200) {
  return NextResponse.json({ status: 'ok', ...data }, { status });
}

export function fail(err: unknown) {
  const e = asAppError(err);
  return NextResponse.json(
    { status: 'error', error: { code: e.code, message: e.message } },
    { status: e.status },
  );
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json();
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
/** Which key signs a step. Unknown values fall back to the step's own role.
 *
 * A plain address is also accepted: the fleet demo keeps many agent keys in one
 * file (BOUNTY_DEMO_KEYS) so a market of twenty agents can be driven without
 * twenty processes. A name that is neither a role nor an address falls back, and
 * an address with no key in the file is refused later, where the key is read.
 */
export function readActor(value: unknown, fallback: 'buyer' | 'agent' | 'helper'): string {
  if (value === 'buyer' || value === 'agent' || value === 'helper') return value;
  if (typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)) return value;
  return fallback;
}
