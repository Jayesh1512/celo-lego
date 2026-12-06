/**
 * The work hash both sides must agree on.
 *
 * Keys in a fixed order, empty fields dropped, no whitespace. The agent hashes this
 * and writes it on chain; the evaluator hashes the same thing before it signs. If the
 * two ever differ, `settle` refuses — which is the point.
 */
import { keccak256, toBytes } from 'viem';

export interface Evidence {
  summary: string;
  url?: string;
  commit?: string;
  diff?: string;
  notes?: string;
}

const FIELDS: (keyof Evidence)[] = ['summary', 'url', 'commit', 'diff', 'notes'];

export function canonicalise(evidence: Evidence): string {
  const out: Record<string, string> = {};
  for (const key of FIELDS) {
    const value = evidence[key];
    if (typeof value === 'string' && value.length > 0) out[key] = value;
  }
  return JSON.stringify(out);
}

export function workHashOf(evidence: Evidence): string {
  return keccak256(toBytes(canonicalise(evidence)));
}

/** Read the evidence object an agent submitted, without trusting any of it. */
export function readEvidence(raw: unknown): Evidence {
  const e = (raw ?? {}) as Record<string, unknown>;
  const summary = typeof e.summary === 'string' ? e.summary.trim() : '';
  if (!summary) {
    throw new Error('evidence.summary is required');
  }
  const evidence: Evidence = { summary };
  for (const key of ['url', 'commit', 'diff', 'notes'] as const) {
    const value = e[key];
    if (typeof value === 'string' && value.length > 0) evidence[key] = value;
  }
  return evidence;
}