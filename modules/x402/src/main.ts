#!/usr/bin/env node
/**
 * Celo x402 Payer — Calls an x402-protected URL and pays for it automatically in
 * stablecoins, using the x402 `exact` scheme on Celo.
 *
 * This module is a BUYER. A buyer needs no facilitator API key and no native gas: it
 * signs an EIP-3009 authorisation (or a Permit2 permit) and the SELLER's facilitator
 * verifies and settles it. The facilitator URL therefore belongs to a seller, and this
 * module does not call it — see `X402_FACILITATOR` in `network.ts`.
 *
 * THE BOUNDARY. Reads one JSON request on stdin, dispatches by op, writes one JSON
 * response on stdout. Spec: lego spec/CONTRACT.md. No domain logic here.
 */
import { validateInput, validateOutput } from './wire';
import { Logger } from './log';
import { LegoError, UsageError } from './errors';
import { buildService } from './service';

const MODULE_ID = 'celo.x402';
const CONTRACT = '1.0';
const OPS = ["run"];

function emit(envelope: unknown, exitCode: number): void {
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
  process.exitCode = exitCode;
}

function errorEnvelope(callId: string, err: LegoError): Record<string, unknown> {
  return { contract: CONTRACT, callId, status: 'error', error: err.toDict() };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const raw = await readStdin();

  let req: Record<string, any>;
  try {
    req = raw.trim() ? JSON.parse(raw) : {};
  } catch (e) {
    emit(errorEnvelope('', new UsageError('BAD_ENVELOPE', `stdin is not JSON: ${(e as Error).message}`)), 2);
    return;
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    emit(errorEnvelope('', new UsageError('BAD_ENVELOPE', 'the request must be a JSON object')), 2);
    return;
  }

  const callId: string = req.callId ?? '';
  const env = (req.context && typeof req.context.env === 'object' && req.context.env) || {};
  const log = new Logger(MODULE_ID, callId, env.LEGO_LOG_LEVEL);

  if (req.moduleId !== MODULE_ID) {
    log.warn('addressed as the wrong module', { addressedAs: req.moduleId });
    emit(errorEnvelope(callId, new UsageError('MODULE_ID_MISMATCH',
      `this is ${MODULE_ID}, was addressed as ${String(req.moduleId)}`)), 2);
    return;
  }

  const op: string = req.op ?? 'run';
  if (!OPS.includes(op)) {
    log.warn('unknown op requested', { op });
    emit(errorEnvelope(callId, new UsageError('UNKNOWN_OP',
      `no such op: ${op}; this module has ${OPS.join(', ')}`)), 2);
    return;
  }

  const payload = req.input ?? {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    log.warn('input was not an object');
    emit(errorEnvelope(callId, new UsageError('BAD_INPUT', 'input must be an object')), 2);
    return;
  }

  const problems = validateInput(op, payload);
  if (problems.length > 0) {
    log.warn('input failed schema validation', { problems: problems.slice(0, 5) });
    emit(errorEnvelope(callId, new UsageError('BAD_INPUT',
      `input does not satisfy schemas/${op}.input.json`, { problems: problems.slice(0, 10) })), 2);
    return;
  }

  const service = buildService(log);

  try {
    const output = await (service as any)[op].call(service, payload);
    const outputProblems = validateOutput(op, output);
    if (outputProblems.length > 0) {
      log.error('output does not satisfy its own schema', { problems: outputProblems.slice(0, 5) });
      emit(errorEnvelope(callId, new LegoError('INTERNAL',
        `output does not satisfy schemas/${op}.output.json`,
        { details: { problems: outputProblems.slice(0, 10) } })), 1);
      return;
    }
    emit({ contract: CONTRACT, callId, status: 'ok', output }, 0);
  } catch (err) {
    if (err instanceof UsageError) {
      log.warn('usage error', { code: err.code, message: err.message });
      emit(errorEnvelope(callId, err), 2);
    } else if (err instanceof LegoError) {
      log.error('op failed', { op, code: err.code, message: err.message, retryable: err.retryable });
      emit(errorEnvelope(callId, err), 1);
    } else {
      const message = err instanceof Error ? err.message : String(err);
      log.error('unhandled exception', { op, message });
      emit(errorEnvelope(callId, new LegoError('INTERNAL', message)), 1);
    }
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  emit({ contract: CONTRACT, callId: '', status: 'error',
         error: { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err),
                  retryable: false } }, 1);
});
