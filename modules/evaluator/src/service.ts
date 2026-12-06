import { LegoError, UsageError } from './errors';
import { defaultPassScore, factoryAddress } from './config';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { SettlementSigner } from './ports';
import type { HashInput, HashOutput, RunInput, RunOutput, SignInput, SignOutput } from './wire';
import { LocalSettlementSigner } from './adapters';
import { canonicalise, scoreDeterministic, scoreWithModel, workHashOf, type Evidence } from './score';

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function buildService(log: Logger) {
  return new EvaluatorService(new LocalSettlementSigner(), log);
}

/**
 * The judge.
 *
 * `run` scores and explains. `sign` binds that score to one bounty, one work hash and
 * one expiry. `hash` computes the work hash both sides must use, so a submission
 * cannot be signed for work that is not the work on chain.
 */
export class EvaluatorService {
  constructor(private readonly signer: SettlementSigner, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const evidence = readEvidence(payload.evidence);
    const hash = workHashOf(evidence);
    const baseline = scoreDeterministic(payload.task, evidence);
    const passMark = defaultPassScore();

    this.log.info('scoring a submission', {
      deterministic: baseline.score, passMark, workHash: hash,
    });

    const refined = await scoreWithModel(payload.task, evidence, baseline.score, this.log);
    const score = refined?.score ?? baseline.score;
    const engine: 'llm' | 'deterministic' = refined ? 'llm' : 'deterministic';

    return {
      score,
      passed: score >= passMark,
      rationale: refined?.rationale ?? rationaleFrom(baseline.rubric),
      engine,
      workHash: hash,
      rubric: (refined?.rubric ?? baseline.rubric) as unknown as Record<string, unknown>[],
    };
  }

  async hash(payload: HashInput): Promise<HashOutput> {
    const evidence = readEvidence(payload.evidence);
    return { workHash: workHashOf(evidence), canonical: canonicalise(evidence) };
  }

  async sign(payload: SignInput): Promise<SignOutput> {
    const net = resolveNetwork(payload.network);
    const factory = factoryAddress(net);

    const escrow = String(payload.escrow ?? '').trim();
    if (!ADDRESS.test(escrow)) throw new UsageError('BAD_INPUT', 'escrow must be a 0x address');
    const workHash = String(payload.workHash ?? '').trim();
    if (!BYTES32.test(workHash)) throw new UsageError('BAD_INPUT', 'workHash must be a 32-byte 0x hash');

    const score = Number(payload.score);
    if (!Number.isInteger(score) || score < 0 || score > 100) {
      throw new UsageError('BAD_INPUT', 'score must be an integer from 0 to 100');
    }
    const bountyId = Number(payload.bountyId);
    if (!Number.isInteger(bountyId) || bountyId < 1) {
      throw new UsageError('BAD_INPUT', 'bountyId must be a whole number of at least 1');
    }
    let nonce: bigint;
    try {
      nonce = BigInt(String(payload.nonce ?? ''));
    } catch {
      throw new UsageError('BAD_INPUT', 'nonce must be a decimal integer string');
    }
    const deadline = BigInt(payload.deadline);
    if (deadline * 1000n < BigInt(Date.now())) {
      throw new UsageError('BAD_INPUT', 'deadline is already in the past; the escrow would refuse this');
    }

    this.log.info('signing a settlement', { network: net.name, factory, bountyId, score, nonce: nonce.toString() });

    try {
      const signed = await this.signer.sign(net, factory, {
        bountyId: BigInt(bountyId), escrow, workHash, score,
        nonce, deadline,
      });
      return {
        signature: signed.signature, evaluator: signed.evaluator, digest: signed.digest,
        network: net.name,
      };
    } catch (err) {
      if (err instanceof LegoError) throw err;
      throw new LegoError('SIGN_FAILED', err instanceof Error ? err.message : String(err));
    }
  }
}

function readEvidence(raw: unknown): Evidence {
  const e = (raw ?? {}) as Record<string, unknown>;
  const summary = typeof e.summary === 'string' ? e.summary.trim() : '';
  if (!summary) throw new UsageError('BAD_INPUT', 'evidence.summary is required');

  const evidence: Evidence = { summary };
  for (const key of ['url', 'commit', 'diff', 'notes'] as const) {
    const value = e[key];
    if (typeof value === 'string' && value.length > 0) evidence[key] = value;
  }
  return evidence;
}

function rationaleFrom(rubric: { name: string; earned: number; weight: number }[]): string {
  return rubric.map((r) => `${r.name} ${r.earned}/${r.weight}`).join('; ');
}