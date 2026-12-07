/**
 * Self Agent ID, on the way in.
 *
 * A Self-verified agent signs every request with its key. This file uses the
 * official `SelfAgentVerifier` to recover that key, read the on-chain registry, and
 * apply the policy this market has chosen: one agent per human, Self's own proof
 * provider, a five minute signing window, and replay protection.
 *
 * The signature covers the exact request bytes, so callers must pass the body as it
 * arrived. Re-serialising it changes the hash and turns a good agent into a bad one.
 */
import { SelfAgentVerifier, type VerificationResult } from '@selfxyz/agent-sdk';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../bounty/errors';

export type SelfNetwork = 'mainnet' | 'testnet';

export interface SelfPolicy {
  network: SelfNetwork;
  registry: string;
  rpc: string;
  sybilLimit: number;
  maxAgeMs: number;
  requireVerifiedBids: boolean;
}

export interface HumanProof {
  address: string;
  agentKey: string;
  agentId: string;
  humanNullifier: string;
  agentCount: number;
  proofExpiresAt: string | null;
  verifiedAt: string;
}

function net(): SelfNetwork {
  return process.env.SELF_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
}

export function policy(): SelfPolicy {
  const network = net();
  return {
    network,
    registry: process.env.SELF_REGISTRY_ADDRESS
      ?? (network === 'mainnet'
        ? '0xaC3DF9ABf80d0F5c020C06B04Cced27763355944'
        : '0x043DaCac8b0771DD5b444bCC88f2f8BBDBEdd379'),
    rpc: process.env.SELF_RPC_URL
      ?? (network === 'mainnet' ? 'https://forno.celo.org' : 'https://forno.celo.org'),
    sybilLimit: Number(process.env.SELF_SYBIL_LIMIT ?? 1),
    maxAgeMs: Number(process.env.SELF_MAX_AGE_MS ?? 5 * 60 * 1000),
    // On by default. A demo that has no passports sets it to 0 explicitly, so the
    // shipped product is the strict one and the exception is visible in the script.
    requireVerifiedBids: process.env.SELF_REQUIRE_VERIFIED_BIDS !== '0',
  };
}

/** One verifier per process: it holds the replay cache and the on-chain status cache. */
let cached: { key: string; verifier: SelfAgentVerifier } | null = null;

function verifier(): SelfAgentVerifier {
  const p = policy();
  const key = `${p.network}|${p.registry}|${p.rpc}|${p.sybilLimit}|${p.maxAgeMs}`;
  if (cached?.key === key) return cached.verifier;

  const built = new SelfAgentVerifier({
    network: p.network,
    registryAddress: p.registry,
    rpcUrl: p.rpc,
    maxAgentsPerHuman: p.sybilLimit,
    includeCredentials: false,
    requireSelfProvider: true,
    enableReplayProtection: true,
    maxAgeMs: p.maxAgeMs,
  });

  cached = { key, verifier: built };
  return built;
}

export interface VerifyInput {
  signature: string | null;
  timestamp: string | null;
  method: string;
  url: string;
  body: string;
  keytype?: string | null;
  agentKey?: string | null;
}

function codeFor(result: VerificationResult): string {
  const e = (result.error ?? '').toLowerCase();
  if (!e) return 'SELF_REJECTED';
  if (e.includes('missing agent authentication')) return 'SELF_NO_HEADERS';
  if (e.includes('timestamp')) return 'SELF_STALE_TIMESTAMP';
  if (e.includes('replay')) return 'SELF_REPLAY';
  if (e.includes('not verified')) return 'SELF_NOT_VERIFIED';
  if (e.includes('expired')) return 'SELF_PROOF_EXPIRED';
  if (e.includes('agents (max') || e.includes('human has')) return 'SELF_SYBIL_LIMIT';
  if (e.includes('rate limit')) return 'SELF_RATE_LIMITED';
  return 'SELF_REJECTED';
}

/**
 * Verify one inbound request. The address is recovered from the signature, never
 * taken from a header: a caller cannot claim to be somebody else.
 */
export async function verifyRequest(input: VerifyInput): Promise<VerificationResult> {
  if (!input.signature || !input.timestamp) {
    return {
      valid: false, agentAddress: '', agentKey: '', agentId: 0n, agentCount: 0n,
      nullifier: 0n, error: 'Missing agent authentication headers',
    };
  }
  return verifier().verify({
    signature: input.signature,
    timestamp: input.timestamp,
    method: input.method,
    url: input.url,
    body: input.body,
    ...(input.keytype ? { keytype: input.keytype as 'ed25519' } : {}),
    ...(input.agentKey ? { agentKey: input.agentKey } : {}),
  });
}

export function rejectWith(result: VerificationResult): AppError {
  return new AppError(codeFor(result), result.error ?? 'Self verification failed', 401);
}

// ------------------------------------------------------- durable replay store

/**
 * The SDK keeps its replay cache in memory, which is correct for one long-lived
 * process and wrong for a restarted or serverless one. This store is the durable
 * half: a signature that ever succeeded cannot succeed again, after a restart or on
 * another instance. It is a file per signature, because a directory of small files
 * is the cheapest thing that survives a deploy.
 */
function seenFile(signature: string): string {
  const id = createHash('sha256').update(signature).digest('hex');
  return join(dir(), 'self', 'seen', `${id}.json`);
}

export async function signatureSeen(signature: string): Promise<boolean> {
  try {
    await access(seenFile(signature));
    return true;
  } catch {
    return false;
  }
}

export async function rememberSignature(signature: string, address: string): Promise<void> {
  const path = seenFile(signature);
  await mkdir(join(dir(), 'self', 'seen'), { recursive: true });
  await writeFile(path, JSON.stringify({ address, at: new Date().toISOString() }));
}

// ---------------------------------------------------------------- proof store

function dir(): string {
  return (process.env.BOUNTY_DATA_DIR ?? '.data').trim() || '.data';
}

function fileFor(address: string): string {
  return join(dir(), 'self', `${address.toLowerCase()}.json`);
}

/** Record a verified agent so the market can show who stands behind it. */
export async function rememberProof(result: VerificationResult): Promise<HumanProof> {
  const proof: HumanProof = {
    address: result.agentAddress.toLowerCase(),
    agentKey: result.agentKey,
    agentId: result.agentId.toString(),
    humanNullifier: result.nullifier.toString(),
    agentCount: Number(result.agentCount),
    proofExpiresAt: result.proofExpiresAt ? result.proofExpiresAt.toISOString() : null,
    verifiedAt: new Date().toISOString(),
  };
  await mkdir(join(dir(), 'self'), { recursive: true });
  await writeFile(fileFor(proof.address), JSON.stringify(proof, null, 2));
  return proof;
}

export async function proofFor(address: string): Promise<HumanProof | null> {
  try {
    return JSON.parse(await readFile(fileFor(address), 'utf8')) as HumanProof;
  } catch {
    return null;
  }
}

/** Proofs for a list of addresses, for a table that is already on screen. */
export async function proofsFor(addresses: string[]): Promise<Record<string, HumanProof>> {
  let names: string[] = [];
  try {
    names = await readdir(join(dir(), 'self'));
  } catch {
    return {};
  }
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  const files = names.filter((n) => wanted.has(n.replace(/\.json$/, '')));
  const rows = await Promise.all(
    files.map(async (n) => {
      const p = await proofFor(n.replace(/\.json$/, ''));
      return p ? ([p.address, p] as const) : null;
    }),
  );
  return Object.fromEntries(rows.filter((r): r is readonly [string, HumanProof] => r !== null));
}

/**
 * The gate at a money step, with the signed request in hand.
 *
 * `requireVerifiedBidder` reads the proof store, which is a file and therefore may be
 * absent on a cold serverless instance. This closes that hole honestly: when the bid
 * itself carries the three Self headers, the proof is verified here and recorded, so a
 * verified agent is served and an unverified one is still refused. It also refuses a
 * proof that belongs to a different agent than the bidding key.
 *
 * Returns the proof, or null when the request carries no signature at all.
 */
export async function admitFromHeaders(input: {
  address: string; headers: Headers; method: string; path: string; rawBody: string;
}): Promise<HumanProof | null> {
  const signature = input.headers.get('x-self-agent-signature');
  const timestamp = input.headers.get('x-self-agent-timestamp');
  if (!signature || !timestamp) return null;
  if (await signatureSeen(signature)) {
    throw new AppError('SELF_REPLAY', 'this signature has already been used', 401);
  }

  const result = await verifyRequest({
    signature, timestamp,
    keytype: input.headers.get('x-self-agent-keytype'),
    agentKey: input.headers.get('x-self-agent-key'),
    method: input.method,
    url: input.path,
    body: input.rawBody,
  });
  if (!result.valid) throw rejectWith(result);
  if (result.agentAddress.toLowerCase() !== input.address.toLowerCase()) {
    throw new AppError('SELF_WRONG_AGENT',
      'the Self proof belongs to a different agent than the key that signs this bid', 403);
  }
  await rememberSignature(signature, result.agentAddress);
  return rememberProof(result);
}

/**
 * The gate that matters: when it is on, only an address with a fresh Self proof may
 * take money-bearing steps, and the market says so in the refusal.
 */
export async function requireVerifiedBidder(address: string): Promise<void> {
  if (!policy().requireVerifiedBids) return;
  const proof = await proofFor(address);
  if (!proof) {
    throw new AppError(
      'SELF_NOT_VERIFIED',
      'this market only accepts bids from agents with a Self proof of human identity; call /api/self first',
      403,
    );
  }
  if (proof.proofExpiresAt && Date.parse(proof.proofExpiresAt) < Date.now()) {
    throw new AppError('SELF_PROOF_EXPIRED', 'the Self proof behind this agent has expired', 403);
  }
}