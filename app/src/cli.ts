#!/usr/bin/env node
/**
 * celo — a command-line app over the lego stdio contract.
 *
 * The app never imports a module. It reads manifests, spawns processes, and reads one
 * JSON object back (see contract.ts).
 *
 * Network selection: --network mainnet|testnet (or CELO_NETWORK). Every module also
 * accepts a `network` field, so one invocation can target either chain.
 */
import { join, resolve } from 'node:path';
import { discover, byId } from './registry';
import { invoke } from './contract';

const ROOT = resolve(__dirname, '..', '..');
const MODULES_DIR = process.env.CELO_MODULES_DIR ?? join(ROOT, 'modules');

function usage(): void {
  process.stdout.write(`celo — Celo toolkit over the lego stdio contract

  READ
    celo network                     which network is active, and its block height
    celo gas                         fees and the cost of a CELO transfer
    celo block [number|latest]       one Celo block
    celo balance <address>           native CELO balance
    celo tx <hash>                   a transaction and its receipt
    celo token <symbol|0x> [address] ERC-20 metadata and balance
    celo agent <agentId>             ERC-8004 identity
    celo verify-tag <hash>           attribution tag on a transaction

  WRITE (need CELO_PRIVATE_KEY)
    celo send <to> <amountCelo>      send native CELO
    celo token-send <token> <to> <amount>
    celo approve <token> <spender> <amount>
    celo agent-register <agentURI>   register on the ERC-8004 Identity Registry
    celo x402 <url>                  pay for an x402 request in stablecoins

  OTHER
    celo tag <code>                  encode an attribution suffix
    celo list                        every module and its ops
    celo doctor                      check setup: network, key, tag
    celo run <id> [op] ['<json>']    invoke any module directly

Options:
  --network mainnet|testnet   override CELO_NETWORK for this call
  --dev                       shorthand for --network testnet
  --debug                     ask modules for debug logs on stderr
`);
}

interface Args { command?: string; rest: string[]; network?: string; debug: boolean; }

function parseArgs(argv: string[]): Args {
  const rest: string[] = [];
  let network: string | undefined;
  let debug = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--debug') { debug = true; continue; }
    if (arg === '--dev') { network = 'testnet'; continue; }
    if (arg === '--network') { network = argv[i + 1]; i += 1; continue; }
    if (arg.startsWith('--network=')) { network = arg.split('=')[1]; continue; }
    rest.push(arg);
  }
  return { command: rest[0], rest: rest.slice(1), network, debug };
}

async function call(id: string, op: string, input: Record<string, unknown>,
                    opts: { network?: string; debug: boolean }): Promise<number> {
  const found = byId(MODULES_DIR, id);
  if (!found) {
    process.stderr.write(`celo: no module ${JSON.stringify(id)}\n`);
    process.stderr.write(`known: ${discover(MODULES_DIR).map((m) => m.manifest.id).join(', ')}\n`);
    return 2;
  }
  if (!found.manifest.ops[op]) {
    process.stderr.write(`celo: ${id} has no op ${JSON.stringify(op)}; ` +
      `it has ${Object.keys(found.manifest.ops).join(', ')}\n`);
    return 2;
  }

  const payload: Record<string, unknown> = { ...input };
  if (opts.network) payload.network = opts.network;

  const outcome = await invoke({
    cwd: found.dir,
    manifest: found.manifest,
    op,
    input: payload,
    logLevel: opts.debug ? 'debug' : 'warn',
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
    // The module exits 2 for a caller mistake and 1 for a handled failure. Keep that
    // distinction: scripts branch on it.
    return outcome.exitCode === 2 ? 2 : 1;
  }
  process.stderr.write(`celo: module crashed (exit ${String(outcome.exitCode)}): ${String(outcome.detail)}\n`);
  return 3;
}

async function doctor(opts: { network?: string; debug: boolean }): Promise<number> {
  const hasKey = Boolean(process.env.CELO_PRIVATE_KEY ?? process.env.AGENT_PRIVATE_KEY);
  const tag = process.env.CELO_ATTRIBUTION_TAG;
  const networkName = opts.network ?? process.env.CELO_NETWORK ?? 'mainnet';

  process.stdout.write(`${hasKey ? 'ok  ' : 'warn'}  ${'private key'.padEnd(14)} ${
    hasKey ? 'set' : 'missing — write ops will fail'}\n`);
  process.stdout.write(`${tag ? 'ok  ' : 'warn'}  ${'attribution tag'.padEnd(14)} ${
    tag ?? 'missing — transactions will not be credited to you'}\n`);
  process.stdout.write(`ok    ${'network'.padEnd(14)} ${networkName}\n`);

  const code = await call('celo.network', 'run', {}, opts);
  if (code !== 0) return code;

  if (hasKey) {
    // Deriving the address here would duplicate module logic; ask the module instead.
    const gas = await call('celo.gas', 'run', {}, opts);
    if (gas !== 0) return gas;
  }
  return 0;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const opts = { network: args.network, debug: args.debug };
  // args.command is already removed: b/c/d are the first, second and third positionals.
  const [b, c, d] = args.rest;

  if (!args.command || ['help', '-h', '--help'].includes(args.command)) {
    usage();
    return args.command ? 0 : 2;
  }

  switch (args.command) {
    case 'list': {
      const modules = discover(MODULES_DIR);
      if (modules.length === 0) { process.stderr.write(`celo: no modules under ${MODULES_DIR}\n`); return 2; }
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

    case 'network': return call('celo.network', 'run', {}, opts);
    case 'gas': return call('celo.gas', 'run', {}, opts);
    case 'block': return call('celo.block', 'run', { number: b ?? 'latest' }, opts);
    case 'balance':
      if (!b) { process.stderr.write('celo: balance needs an address\n'); return 2; }
      return call('celo.balance', 'run', { address: b }, opts);
    case 'tx':
      if (!b) { process.stderr.write('celo: tx needs a hash\n'); return 2; }
      return call('celo.tx', 'run', { hash: b }, opts);
    case 'token':
      if (!b) { process.stderr.write('celo: token needs a symbol or address\n'); return 2; }
      return call('celo.token', 'run', { token: b, ...(c ? { address: c } : {}) }, opts);
    case 'agent':
      if (!b) { process.stderr.write('celo: agent needs an agentId\n'); return 2; }
      return call('celo.agent', 'run', { agentId: b }, opts);
    case 'agent-register':
      if (!b) { process.stderr.write('celo: agent-register needs an agentURI\n'); return 2; }
      return call('celo.agent', 'register', { agentURI: b }, opts);

    case 'send':
      if (!b || !c) { process.stderr.write('celo: send needs <to> <amountCelo>\n'); return 2; }
      return call('celo.transfer', 'run', { to: b, amountCelo: c }, opts);
    case 'token-send':
      if (!b || !c || !d) { process.stderr.write('celo: token-send needs <token> <to> <amount>\n'); return 2; }
      return call('celo.token', 'transfer', { token: b, to: c, amount: d }, opts);
    case 'approve':
      if (!b || !c || !d) { process.stderr.write('celo: approve needs <token> <spender> <amount>\n'); return 2; }
      return call('celo.token', 'approve', { token: b, spender: c, amount: d }, opts);

    case 'x402':
      if (!b) { process.stderr.write('celo: x402 needs a url\n'); return 2; }
      return call('celo.x402', 'run', { url: b, ...(c ? { maxAmountPerPayment: c } : {}) }, opts);

    case 'tag':
      if (!b) { process.stderr.write('celo: tag needs a code\n'); return 2; }
      return call('celo.attribution', 'run', { code: b }, opts);
    case 'verify-tag':
      if (!b) { process.stderr.write('celo: verify-tag needs a hash\n'); return 2; }
      return call('celo.attribution', 'verify', { hash: b }, opts);

    case 'doctor': return doctor(opts);

    case 'run': {
      if (!b) { process.stderr.write('celo: run needs a module id\n'); return 2; }
      const op = c && !c.trim().startsWith('{') ? c : 'run';
      const rawInput = c && c.trim().startsWith('{') ? c : d;
      let input: Record<string, unknown> = {};
      if (rawInput) {
        try { input = JSON.parse(rawInput) as Record<string, unknown>; }
        catch (err) { process.stderr.write(`celo: input is not valid JSON: ${String(err)}\n`); return 2; }
      }
      return call(b, op, input, opts);
    }

    default:
      process.stderr.write(`celo: unknown command ${JSON.stringify(args.command)}\n`);
      usage();
      return 2;
  }
}

main().then((code) => { process.exitCode = code; })
      .catch((err) => {
        process.stderr.write(`celo: fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
        process.exitCode = 1;
      });
