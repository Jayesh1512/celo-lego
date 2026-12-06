import { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/http';
import { AppError } from '@/lib/bounty/errors';
import {
  policy, rememberProof, rememberSignature, rejectWith, signatureSeen, verifyRequest,
} from '@/lib/self/verifier';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The policy this market applies, and the registries it reads. Public on purpose. */
export async function GET() {
  const p = policy();
  return ok({
    self: {
      network: p.network,
      registry: p.registry,
      rpc: p.rpc,
      sybilLimit: p.sybilLimit,
      maxAgeMs: p.maxAgeMs,
      requireVerifiedBids: p.requireVerifiedBids,
      headers: ['x-self-agent-address', 'x-self-agent-signature', 'x-self-agent-timestamp'],
    },
  });
}

/**
 * Verify one signed agent request and remember the proof.
 *
 * The body is read as text and passed on untouched: the signature covers these exact
 * bytes. On success the agent's on-chain ID, its human's nullifier and the proof
 * expiry are returned, and written to the proof store so the market can show them.
 */
export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    const url = req.nextUrl.pathname + (req.nextUrl.search || '');
    const signature = req.headers.get('x-self-agent-signature');

    // Durable replay check first: the SDK's cache dies with the process.
    if (signature && await signatureSeen(signature)) {
      throw new AppError('SELF_REPLAY', 'this signature has already been used', 401);
    }

    const result = await verifyRequest({
      signature: req.headers.get('x-self-agent-signature'),
      timestamp: req.headers.get('x-self-agent-timestamp'),
      keytype: req.headers.get('x-self-agent-keytype'),
      agentKey: req.headers.get('x-self-agent-key'),
      method: req.method,
      url,
      body: raw,
    });

    if (!result.valid) throw rejectWith(result);

    if (signature) await rememberSignature(signature, result.agentAddress);
    const proof = await rememberProof(result);
    return ok({
      verified: true,
      agent: {
        address: result.agentAddress,
        agentId: result.agentId.toString(),
        agentKey: result.agentKey,
        humanNullifier: result.nullifier.toString(),
        agentCount: Number(result.agentCount),
        proofExpiresAt: result.proofExpiresAt ? result.proofExpiresAt.toISOString() : null,
      },
      proof,
    });
  } catch (err) {
    return fail(err);
  }
}