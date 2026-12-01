/**
 * The CONSUMER side of the lego contract (spec/CONTRACT.md).
 *
 * An app runs modules; it never imports them. This file is the whole of that
 * relationship: build an envelope, spawn the argv from the manifest, read one JSON
 * object back, and decide what the result *means* — including the distinction
 * between a reported error and a crash.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const CONTRACT = '1.0';

export interface Manifest {
  manifestVersion: string;
  id: string;
  version: string;
  contract: string;
  title: string;
  description?: string;
  kind?: string;
  command: string[];
  ops: Record<string, { description?: string; idempotent?: boolean }>;
  kindConsumes?: string[];
  kindProduces?: string[];
}

export interface Outcome {
  kind: 'ok' | 'error' | 'crash';
  exitCode: number | null;
  envelope?: any;
  stderr: string;
  detail?: string;
}

export interface InvokeOptions {
  cwd: string;
  manifest: Manifest;
  op?: string;
  input: unknown;
  logLevel?: string;
  timeoutMs?: number;
}

/** Spawn one module exactly as the contract prescribes. */
export function invoke({ cwd, manifest, op = 'run', input, logLevel = 'warn',
                         timeoutMs = 60_000 }: InvokeOptions): Promise<Outcome> {
  const [command, ...args] = manifest.command;
  const callId = randomUUID();

  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    const finish = (outcome: Outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    child.on('error', (err) => {
      finish({ kind: 'crash', exitCode: null, stderr,
               detail: `could not spawn ${command}: ${err.message}` });
    });

    child.on('close', (exitCode) => {
      let envelope: any;
      try {
        envelope = JSON.parse(stdout);
      } catch {
        // No parseable envelope. Whatever the exit code said, this is a crash:
        // Node and Python both exit 1 on an uncaught exception.
        finish({ kind: 'crash', exitCode, stderr,
                 detail: 'module produced no JSON envelope on stdout' });
        return;
      }

      if (envelope.callId !== callId) {
        finish({ kind: 'crash', exitCode, stderr,
                 detail: `callId mismatch: sent ${callId}, got ${String(envelope.callId)}` });
        return;
      }
      if (envelope.contract !== CONTRACT) {
        finish({ kind: 'crash', exitCode, stderr,
                 detail: `contract mismatch: app speaks ${CONTRACT}, module speaks ${String(envelope.contract)}` });
        return;
      }
      if (envelope.status === 'ok') {
        if (exitCode !== 0) {
          finish({ kind: 'crash', exitCode, stderr,
                   detail: `status ok but exit code ${exitCode}` });
          return;
        }
        finish({ kind: 'ok', exitCode, envelope, stderr });
        return;
      }
      if (envelope.status === 'error') {
        finish({ kind: 'error', exitCode, envelope, stderr });
        return;
      }
      finish({ kind: 'crash', exitCode, stderr,
               detail: `unknown status ${JSON.stringify(envelope.status)}` });
    });

    child.stdin.end(JSON.stringify({
      contract: CONTRACT,
      callId,
      moduleId: manifest.id,
      op,
      input,
      context: { cwd, env: { LEGO_LOG_LEVEL: logLevel } },
    }));
  });
}
