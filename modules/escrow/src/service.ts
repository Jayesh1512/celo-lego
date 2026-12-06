import { LegoError, UsageError } from './errors';
import { Logger } from './log';
import { factoryAddress, defaultEvaluator } from './factory';
import { resolveNetwork, resolveToken, type Network } from './network';
import type { EscrowChain } from './ports';
import type {
  AssignInput, AssignOutput, BidInput, BidOutput, ListInput, ListOutput, PostInput, PostOutput,
  RefundInput, RefundOutput, RunInput, RunOutput, SettleInput, SettleOutput, SubmitInput, SubmitOutput,
} from './wire';
import { ViemEscrowChain, fromAtomic, toAtomic, tokenDecimals } from './adapters';
import { attributionCode } from './wallet';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;

export function buildService(log: Logger) {
  return new EscrowService(new ViemEscrowChain(), log);
}

/**
 * The bounty market, as eight ops.
 *
 * Nothing here holds money or decides a winner. Every rule lives in the escrow
 * contract; this service reads it, calls it, and turns reverts into errors a
 * caller can act on.
 */
export class EscrowService {
  constructor(private readonly chain: EscrowChain, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    this.log.info('reading a bounty', { network: net.name, escrow });
    const bounty = await this.chain.read(net, escrow);
    return { ...bounty, network: net.name, explorerUrl: `${net.explorer}/address/${escrow}` };
  }

  async list(payload: ListInput): Promise<ListOutput> {
    const net = resolveNetwork(payload.network);
    const factory = factoryAddress(net);
    const limit = Number(payload.limit ?? 20);
    this.log.info('listing bounties', { network: net.name, factory, limit });
    const bounties = await this.chain.list(net, factory, limit);
    return {
      count: bounties.length, bounties: bounties as unknown as Record<string, unknown>[], network: net.name,
      explorerUrl: `${net.explorer}/address/${factory}`,
    };
  }

  async post(payload: PostInput): Promise<PostOutput> {
    const net = resolveNetwork(payload.network);
    const factory = factoryAddress(net);
    const token = resolveToken(payload.token ?? 'USDC', net);
    const decimals = await tokenDecimals(net, token);
    const amountAtomic = toAtomic(payload.budgetUsdc, decimals);
    const evaluator = payload.evaluator
      ? addressOf(payload.evaluator, 'evaluator')
      : defaultEvaluator();

    const passScore = Number(payload.passScore ?? 70);
    if (!Number.isInteger(passScore) || passScore < 0 || passScore > 100) {
      throw new UsageError('BAD_INPUT', 'passScore must be an integer from 0 to 100');
    }

    const bidSeconds = minutes(payload.bidMinutes, 'bidMinutes');
    const workSeconds = minutes(payload.workMinutes, 'workMinutes');
    const settleSeconds = minutes(payload.settleMinutes, 'settleMinutes');

    this.log.info('posting a bounty', {
      network: net.name, factory, token, amountAtomic: amountAtomic.toString(),
      bidSeconds, workSeconds, settleSeconds, passScore,
    });

    const created = await this.chain.post(net, factory, {
      task: payload.task,
      amountAtomic,
      token,
      bidSeconds,
      workSeconds,
      settleSeconds,
      passScore,
      evaluator,
      parentBountyId: Number(payload.parentBountyId ?? 0),
      feeCurrency: payload.feeCurrency,
    });

    const bounty = await this.chain.read(net, created.escrow);
    const tag = attributionCode();
    if (!tag) this.log.warn('CELO_ATTRIBUTION_TAG is unset; this bounty will not be credited');

    return {
      bountyId: created.bountyId, escrow: created.escrow, hash: created.hash, from: created.from,
      budgetAtomic: amountAtomic.toString(),
      bidDeadline: bounty.bidDeadline, workDeadline: bounty.workDeadline,
      settleDeadline: bounty.settleDeadline,
      network: net.name, explorerUrl: `${net.explorer}/tx/${created.hash}`,
      attributionTag: tag ?? '',
    };
  }

  async bid(payload: BidInput): Promise<BidOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    const bounty = await this.chain.read(net, escrow);
    if (bounty.status !== 'open') {
      throw new LegoError('BOUNTY_NOT_OPEN', `bounty ${bounty.bountyId} is ${bounty.status}, so it takes no bids`);
    }
    const decimals = await tokenDecimals(net, bounty.token);
    const amountAtomic = toAtomic(payload.amountUsdc, decimals);
    if (amountAtomic > BigInt(bounty.budget)) {
      throw new UsageError('BAD_INPUT',
        `a bid of ${payload.amountUsdc} is above the budget of ${fromAtomic(bounty.budget, decimals)}`);
    }

    this.log.info('placing a bid', { network: net.name, escrow, amountAtomic: amountAtomic.toString() });
    const sent = await this.chain.bid(net, escrow, amountAtomic, payload.feeCurrency);
    const tag = attributionCode();

    return {
      escrow, agent: sent.agent, amountAtomic: amountAtomic.toString(), hash: sent.hash,
      status: 'open', network: net.name, explorerUrl: `${net.explorer}/tx/${sent.hash}`,
      attributionTag: tag ?? '',
    };
  }

  async assign(payload: AssignInput): Promise<AssignOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    const agent = payload.agent ? addressOf(payload.agent, 'agent') : undefined;

    this.log.info('assigning the winner', {
      network: net.name, escrow, by: agent ? 'buyer' : 'contract',
    });
    const result = await this.chain.assign(net, escrow, agent, payload.feeCurrency);
    const tag = attributionCode();

    return {
      escrow, winner: result.winner, winnerBid: result.winnerBid, selection: result.selection,
      hash: result.hash, status: 'assigned', network: net.name,
      explorerUrl: `${net.explorer}/tx/${result.hash}`, attributionTag: tag ?? '',
    };
  }

  async submit(payload: SubmitInput): Promise<SubmitOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    const workHash = String(payload.workHash ?? '').trim();
    if (!BYTES32.test(workHash)) {
      throw new UsageError('BAD_INPUT', 'workHash must be a 32-byte 0x hash');
    }

    const bounty = await this.chain.read(net, escrow);
    if (bounty.status !== 'assigned') {
      throw new LegoError('BOUNTY_NOT_ASSIGNED', `bounty ${bounty.bountyId} is ${bounty.status}, not assigned`);
    }

    this.log.info('submitting work', { network: net.name, escrow, workHash });
    const sent = await this.chain.submit(net, escrow, workHash, payload.feeCurrency);
    const tag = attributionCode();

    return {
      escrow, workHash, status: 'submitted', hash: sent.hash, network: net.name,
      explorerUrl: `${net.explorer}/tx/${sent.hash}`, attributionTag: tag ?? '',
    };
  }

  async settle(payload: SettleInput): Promise<SettleOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    const score = Number(payload.score);
    if (!Number.isInteger(score) || score < 0 || score > 100) {
      throw new UsageError('BAD_INPUT', 'score must be an integer from 0 to 100');
    }
    const signature = String(payload.signature ?? '').trim();
    if (!SIGNATURE.test(signature)) {
      throw new UsageError('BAD_INPUT', 'signature must be 65 bytes of 0x hex');
    }
    let nonce: bigint;
    try {
      nonce = BigInt(String(payload.nonce ?? ''));
    } catch {
      throw new UsageError('BAD_INPUT', 'nonce must be a decimal integer string');
    }
    const deadline = BigInt(payload.deadline);

    const before = await this.chain.read(net, escrow);
    this.log.info('settling with a signed score', {
      network: net.name, escrow, score, bountyId: before.bountyId,
    });

    const sent = await this.chain.settle(
      net, escrow, score, nonce, deadline, signature, payload.feeCurrency,
    );
    const after = await this.chain.read(net, escrow);
    const passed = after.status === 'passed';
    const tag = attributionCode();

    return {
      escrow, score, passed, status: after.status, hash: sent.hash, frontier: after.status,
      network: net.name, explorerUrl: `${net.explorer}/tx/${sent.hash}`,
      attributionTag: tag ?? '',
    };
  }

  async refund(payload: RefundInput): Promise<RefundOutput> {
    const net = resolveNetwork(payload.network);
    const escrow = addressOf(payload.escrow, 'escrow');
    const reason = payload.reason;
    if (!['failed', 'no_bids', 'silent'].includes(reason)) {
      throw new UsageError('BAD_INPUT', 'reason must be failed, no_bids or silent');
    }

    this.log.info('refunding the buyer', { network: net.name, escrow, reason });
    const sent = await this.chain.refund(net, escrow, reason, payload.feeCurrency);
    const after = await this.chain.state(net, escrow);
    const tag = attributionCode();

    return {
      escrow, amount: after.balance, reason, status: after.status, hash: sent.hash,
      network: net.name, explorerUrl: `${net.explorer}/tx/${sent.hash}`,
      attributionTag: tag ?? '',
    };
  }
}

function addressOf(value: unknown, field: string): string {
  const s = String(value ?? '').trim();
  if (!ADDRESS.test(s)) {
    throw new UsageError('BAD_INPUT', `${field} must be a 0x address, got ${JSON.stringify(value)}`);
  }
  return s;
}

function minutes(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new UsageError('BAD_INPUT', `${field} must be a whole number of minutes of at least 1`);
  }
  return n * 60;
}