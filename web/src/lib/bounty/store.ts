/**
 * Submitted evidence, kept so the evaluator can score work it did not see arrive.
 *
 * The chain stores one hash, not the report. This small store keys that report by
 * escrow address. It is deliberately boring: a directory of JSON files. In production
 * the artefact would be pinned to content-addressed storage and the hash would point
 * at it; for a demo on one host, a file is enough.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Evidence } from './evidence';
import type { Quote } from './estimator';

/**
 * A copy of the submission that outlives a failed write.
 *
 * On a serverless host the filesystem is read-only and each request may reach a
 * cold instance, so a file is a courtesy and memory is the fallback. The chain still
 * holds the hash; this only lets the evaluator see the report it is scoring.
 */
const memory = new Map<string, Evidence>();

function dir(): string {
  return (process.env.BOUNTY_DATA_DIR ?? '.data').trim() || '.data';
}

function fileFor(escrow: string): string {
  return join(dir(), 'submissions', `${escrow.toLowerCase()}.json`);
}

export async function saveSubmission(escrow: string, evidence: Evidence, workHash: string): Promise<void> {
  memory.set(escrow.toLowerCase(), evidence);
  try {
    const path = fileFor(escrow);
    await mkdir(join(dir(), 'submissions'), { recursive: true });
    await writeFile(path, JSON.stringify({ escrow, workHash, evidence, at: new Date().toISOString() }, null, 2));
  } catch { /* read-only host: the copy in memory is all there is */ }
}

export async function loadSubmission(escrow: string): Promise<Evidence | null> {
  const hit = memory.get(escrow.toLowerCase());
  if (hit) return hit;
  try {
    const raw = JSON.parse(await readFile(fileFor(escrow), 'utf8')) as { evidence?: Evidence };
    return raw.evidence?.summary ? raw.evidence : null;
  } catch {
    return null;
  }
}
// ------------------------------------------------------------------- quotes

function quotesFile(escrow: string): string {
  return join(dir(), 'quotes', `${escrow.toLowerCase()}.json`);
}

/**
 * What each agent thought the task would cost before it bid.
 *
 * The bid itself is on chain; the reasoning behind it is too big and too private for
 * calldata, so it is kept beside the escrow. If the file is missing the page simply
 * has no plan column: a quote is a courtesy, never part of the settlement.
 */
export async function saveQuote(escrow: string, quote: Quote): Promise<void> {
  if (!quote.agent) return;
  quotes.set(`${escrow.toLowerCase()}:${quote.agent.toLowerCase()}`, quote);
  try {
    const path = quotesFile(escrow);
    await mkdir(join(dir(), 'quotes'), { recursive: true });
    let all: Record<string, Quote> = {};
    try {
      all = JSON.parse(await readFile(path, 'utf8')) as Record<string, Quote>;
    } catch { /* first quote for this escrow */ }
    all[quote.agent.toLowerCase()] = quote;
    await writeFile(path, JSON.stringify(all, null, 2));
  } catch { /* read-only host */ }
}

const quotes = new Map<string, Quote>();

export async function loadQuotes(escrow: string): Promise<Record<string, Quote>> {
  const out: Record<string, Quote> = {};
  for (const [key, quote] of quotes) {
    const [esc, agent] = key.split(':');
    if (esc === escrow.toLowerCase()) out[agent] = quote;
  }
  try {
    return { ...(JSON.parse(await readFile(quotesFile(escrow), 'utf8')) as Record<string, Quote>), ...out };
  } catch {
    return out;
  }
}
