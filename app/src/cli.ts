#!/usr/bin/env node
/**
 * celo — a small app over the lego stdio contract.
 *
 *   celo list                       what modules exist and what they can do
 *   celo run <id> ['<json input>']  invoke one module's `run` op
 *   celo block | balance | tx ...   shorthands for the Celo modules
 *
 * The app never imports a module. It reads manifests, spawns processes, and reads
 * one JSON object back.
 */
import { resolve, join } from 'node:path';
import { discover, byId } from './registry';
import { invoke } from './contract';

const ROOT = resolve(__dirname, '..', '..');
// Overridable so the test suite can point the app at a fake module without a chain.
const MODULES_DIR = process.env.CELO_MODULES_DIR ?? join(ROOT, 'modules');

function usage(): void {
  process.stdout.write(`celo — run Celo modules over the lego stdio contract

  celo list                        list modules and their capabilities
  celo run <id> ['<json>']         invoke a module's run op
  celo block [number|latest]       latest (or a given) Celo block
  celo balance <address>           native CELO balance of an address
  celo tx <hash>                   a transaction and its receipt

Options:
  --debug                          ask the module for debug-level logs on stderr
`);
}

async function runOne(id: string, input: unknown, debug: boolean): Promise<number> {
  const found = byId(MODULES_DIR, id);
  if (!found) {
    process.stderr.write(`celo: no module with id ${JSON.stringify(id)}\n`);
    process.stderr.write(`known ids: ${discover(MODULES_DIR).map((m) => m.manifest.id).join(', ')}\n`);
    return 2;
  }

  const outcome = await invoke({
    cwd: found.dir,
    manifest: found.manifest,
    input,
    logLevel: debug ? 'debug' : 'warn',
  });

  if (outcome.stderr.trim()) process.stderr.write(outcome.stderr);

  if (outcome.kind === 'ok') {
    process.stdout.write(`${JSON.stringify(outcome.envelope.output, null, 2)}\n`);
    return 0;
  }
  if (outcome.kind === 'error') {
    const err = outcome.envelope.error ?? {};
    process.stderr.write(`celo: ${err.code}: ${err.message} (retryable=${err.retryable})\n`);
    if (err.details) process.stderr.write(`${JSON.stringify(err.details, null, 2)}\n`);
    return 1;
  }
  process.stderr.write(`celo: module crashed (exit ${String(outcome.exitCode)}): ${String(outcome.detail)}\n`);
  return 3;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const debug = argv.includes('--debug');
  const args = argv.filter((a) => a !== '--debug');
  const [command, ...rest] = args;

  if (!command || command === 'help' || command === '-h' || command === '--help') {
    usage();
    return command ? 0 : 2;
  }

  if (command === 'list') {
    const modules = discover(MODULES_DIR);
    if (modules.length === 0) {
      process.stderr.write(`celo: no modules under ${MODULES_DIR}\n`);
      return 2;
    }
    for (const { manifest } of modules) {
      process.stdout.write(`${manifest.id}  ${manifest.version}  ${manifest.kind ?? ''}\n`);
      if (manifest.description) process.stdout.write(`  ${manifest.description}\n`);
      for (const [op, spec] of Object.entries(manifest.ops ?? {})) {
        process.stdout.write(`  ${op}${spec.idempotent ? ' [idempotent]' : ''} — ${spec.description ?? ''}\n`);
      }
      process.stdout.write('\n');
    }
    return 0;
  }

  if (command === 'run') {
    const [id, inputJson] = rest;
    if (!id) {
      process.stderr.write('celo: run needs a module id\n');
      return 2;
    }
    let input: unknown = {};
    if (inputJson) {
      try {
        input = JSON.parse(inputJson);
      } catch (err) {
        process.stderr.write(`celo: input is not valid JSON: ${String(err)}\n`);
        return 2;
      }
    }
    return runOne(id, input, debug);
  }

  if (command === 'block') {
    const number = rest[0] ?? 'latest';
    return runOne('celo.block', { number }, debug);
  }

  if (command === 'balance') {
    const address = rest[0];
    if (!address) {
      process.stderr.write('celo: balance needs an address\n');
      return 2;
    }
    return runOne('celo.balance', { address }, debug);
  }

  if (command === 'tx') {
    const hash = rest[0];
    if (!hash) {
      process.stderr.write('celo: tx needs a transaction hash\n');
      return 2;
    }
    return runOne('celo.tx', { hash }, debug);
  }

  process.stderr.write(`celo: unknown command ${JSON.stringify(command)}\n`);
  usage();
  return 2;
}

main().then((code) => { process.exitCode = code; })
      .catch((err) => {
        process.stderr.write(`celo: fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
        process.exitCode = 1;
      });
