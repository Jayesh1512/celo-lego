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
/** Which key signs a step. Unknown values fall back to the step's own role. */
export function readActor(value: unknown, fallback: 'buyer' | 'agent' | 'helper') {
  return value === 'buyer' || value === 'agent' || value === 'helper' ? value : fallback;
}
