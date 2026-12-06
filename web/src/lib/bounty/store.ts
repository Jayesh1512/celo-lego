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

function dir(): string {
  return (process.env.BOUNTY_DATA_DIR ?? '.data').trim() || '.data';
}

function fileFor(escrow: string): string {
  return join(dir(), 'submissions', `${escrow.toLowerCase()}.json`);
}

export async function saveSubmission(escrow: string, evidence: Evidence, workHash: string): Promise<void> {
  const path = fileFor(escrow);
  await mkdir(join(dir(), 'submissions'), { recursive: true });
  await writeFile(path, JSON.stringify({ escrow, workHash, evidence, at: new Date().toISOString() }, null, 2));
}

export async function loadSubmission(escrow: string): Promise<Evidence | null> {
  try {
    const raw = JSON.parse(await readFile(fileFor(escrow), 'utf8')) as { evidence?: Evidence };
    return raw.evidence?.summary ? raw.evidence : null;
  } catch {
    return null;
  }
}