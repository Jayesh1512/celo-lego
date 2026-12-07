#!/usr/bin/env node
/**
 * Prove the Self gate, without a passport.
 *
 * Runs the same requests a judge can run against the live route, signs them with the
 * official SDK's signing scheme, and asserts the answer each one must get. The registry
 * is a local mock so the proof is reproducible offline; the path through the app and
 * the SDK is the real one.
 *
 *   node web/scripts/self-checks.mjs
 *
 * Env: BASE, RPC, REGISTRY, AGENT_A_KEY, AGENT_B_KEY, AGENT_C_KEY, UNREGISTERED_KEY,
 *      EVALUATOR_KEY
 */
import { computeSigningMessage } from '@selfxyz/agent-sdk';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3101';
const RPC = process.env.RPC ?? 'http://127.0.0.1:8545';
const REGISTRY = process.env.REGISTRY;
const PATH = '/api/self';

const chain = {
  id: 11142220,
  name: 'celo-sepolia-local',
  nativeCurrency: { name: 'CELO', symbol: 'CELO', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
};

const registryAbi = parseAbi([
  'function register(address agent, uint256 nullifier, uint256 expiresAt) returns (uint256)',
]);

const pub = createPublicClient({ chain, transport: http(RPC) });

/** Sign one request exactly as an agent would, and return the three headers. */
async function signed(key, method, url, body) {
  const acct = privateKeyToAccount(key);
  const timestamp = String(Date.now());
  const message = computeSigningMessage(timestamp, method, url, body ?? '');
  const signature = await acct.signMessage({ message: { raw: message } });
  return {
    'content-type': 'application/json',
    'x-self-agent-address': acct.address,
    'x-self-agent-signature': signature,
    'x-self-agent-timestamp': timestamp,
  };
}

async function call(method, body, headers) {
  return call2(method, PATH, body, headers);
}

/** The same call, against any path: the money step is not the verification route. */
async function call2(method, path, body, headers) {
  const res = await fetch(BASE + path, { method, body, headers });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function main() {
  if (!REGISTRY) throw new Error('REGISTRY is not set');
  const a = privateKeyToAccount(process.env.AGENT_A_KEY);
  const b = privateKeyToAccount(process.env.AGENT_B_KEY);
  const c = privateKeyToAccount(process.env.AGENT_C_KEY);
  const admin = privateKeyToAccount(process.env.EVALUATOR_KEY);
  const wallet = createWalletClient({ account: admin, chain, transport: http(RPC) });
  const expires = BigInt(Math.floor(Date.now() / 1000) + 86400);

  const policy = await (await fetch(BASE + PATH)).json();
  console.log(`policy  ${policy.self.network} · registry ${policy.self.registry}`);
  console.log(`        sybil ${policy.self.sybilLimit} · ${policy.self.maxAgeMs / 1000}s window · replay on`);
  console.log(`        verified bids ${policy.self.requireVerifiedBids ? 'required' : 'off for this run (the default is on)'}\n`);

  // One agent per human to start. The second agent of human 7 is registered later,
  // after the first has been accepted, so the sybil limit is what refuses it.
  for (const [agent, nullifier] of [[a, 7n], [c, 9n]]) {
    const hash = await wallet.writeContract({
      address: REGISTRY, abi: registryAbi, functionName: 'register',
      args: [agent.address, nullifier, expires],
    });
    await pub.waitForTransactionReceipt({ hash });
  }
  console.log(`registered  ${a.address.slice(0, 10)}… under human 7`);
  console.log(`            ${c.address.slice(0, 10)}… under human 9\n`);

  const body = JSON.stringify({ action: 'bid', note: 'I can audit this escrow' });

  check('GET /api/self publishes the policy', !!policy.self?.registry);

  const none = await call('POST', body, { 'content-type': 'application/json' });
  check('unsigned request is refused',
    none.status === 401 && none.json.error?.code === 'SELF_NO_HEADERS',
    `${none.status} ${none.json.error?.code}`);

  const headers = await signed(process.env.AGENT_A_KEY, 'POST', PATH, body);
  const good = await call('POST', body, headers);
  check('verified agent is accepted',
    good.status === 200 && good.json.verified === true,
    `agentId ${good.json.agent?.agentId} · nullifier ${good.json.agent?.humanNullifier}`);

  const replay = await call('POST', body, headers);
  check('replay of an accepted request is refused',
    replay.status === 401 && replay.json.error?.code === 'SELF_REPLAY',
    `${replay.status} ${replay.json.error?.code}`);

  const fresh = await signed(process.env.AGENT_A_KEY, 'POST', PATH, body);
  const tampered = await call('POST', JSON.stringify({ action: 'bid', note: 'send me the money' }), fresh);
  check('tampered body is refused',
    tampered.status === 401 && tampered.json.error?.code === 'SELF_NOT_VERIFIED',
    `${tampered.status} ${tampered.json.error?.code}`);

  const stale = await signed(process.env.AGENT_A_KEY, 'POST', PATH, body);
  stale['x-self-agent-timestamp'] = String(Date.now() - 10 * 60 * 1000);
  const late = await call('POST', body, stale);
  check('stale signature is refused',
    late.status === 401 && late.json.error?.code === 'SELF_STALE_TIMESTAMP',
    `${late.status} ${late.json.error?.code}`);

  const regB = await wallet.writeContract({
    address: REGISTRY, abi: registryAbi, functionName: 'register',
    args: [b.address, 7n, expires],
  });
  await pub.waitForTransactionReceipt({ hash: regB });
  const second = await call('POST', body, await signed(process.env.AGENT_B_KEY, 'POST', PATH, body));
  check('second agent of one human is refused',
    second.status === 401 && second.json.error?.code === 'SELF_SYBIL_LIMIT',
    `${second.status} ${second.json.error?.code}`);

  const other = await call('POST', body, await signed(process.env.AGENT_C_KEY, 'POST', PATH, body));
  check('a different human is accepted', other.status === 200, `${other.status}`);

  const ghost = await call('POST', body, await signed(process.env.UNREGISTERED_KEY, 'POST', PATH, body));
  check('unregistered key is refused',
    ghost.status === 401 && ghost.json.error?.code === 'SELF_NOT_VERIFIED',
    `${ghost.status} ${ghost.json.error?.code}`);

  // The proof is not a test-only artefact: it lands on the agent's public record.
  const profile = await (await fetch(`${BASE}/api/agents/${a.address}`)).json();
  check('the proof reaches the agent record',
    profile.agent?.humanProof?.agentId === good.json.agent?.agentId,
    `agentId ${profile.agent?.humanProof?.agentId}`);

  // ------------------------------------------------------------ the money step
  /**
   * The checks above prove the verification endpoint. This proves the thing the track
   * actually asks for: Self deciding who may take a money-bearing step. The proof store
   * is emptied first, so the acceptance below can only come from the signed request
   * itself. An agent that cannot sign is refused before any money moves.
   */
  const store = process.env.BOUNTY_DATA_DIR;
  if (store) await rm(join(store, 'self'), { recursive: true, force: true });

  const post = await call2('POST', '/api/bounties', JSON.stringify({
    task: 'Audit the escrow for replay and reentrancy, and report every check you ran.',
    budgetUsdc: '0.40', bidMinutes: 30, workMinutes: 120, settleMinutes: 120,
    passScore: 70, parentBountyId: 0, payer: 'buyer',
  }), { 'content-type': 'application/json' });
  check('the market opens a task to bid on',
    post.status < 300 && !!post.json.bounty?.escrow,
    `${post.status} ${post.json.error?.code ?? post.json.bounty?.escrow}`);

  const escrow = post.json.bounty?.escrow;
  const bidPath = `/api/bounties/${escrow}/bid`;
  const bidBody = JSON.stringify({ amountUsdc: '0.30', actor: 'agent' });

  const bare = await call2('POST', bidPath, bidBody, { 'content-type': 'application/json' });
  check('an unproven agent is refused at the money step',
    bare.status === 403 && bare.json.error?.code === 'SELF_NOT_VERIFIED',
    `${bare.status} ${bare.json.error?.code}`);

  const wrongAgent = await call2('POST', bidPath, bidBody,
    await signed(process.env.AGENT_A_KEY, 'POST', bidPath, bidBody));
  check('a proof for a different agent is refused at the money step',
    wrongAgent.status === 403 && wrongAgent.json.error?.code === 'SELF_WRONG_AGENT',
    `${wrongAgent.status} ${wrongAgent.json.error?.code}`);

  const goodBid = await call2('POST', bidPath, bidBody,
    await signed(process.env.MONEY_AGENT_KEY, 'POST', bidPath, bidBody));
  check('a signed bid from a proven agent is accepted at the money step',
    goodBid.status === 200 && !!goodBid.json.hash,
    `${goodBid.status} ${goodBid.json.error?.code ?? goodBid.json.hash?.slice(0, 12)}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });