/**
 * The escrow contract, as this application needs it.
 *
 * Everything here is chain I/O: encode a call, send it, decode what came back.
 * No decision lives in this file. Who wins, whether the work passes, and when money
 * moves are decided in `lib/bounty` and enforced by the contract itself.
 */
import {
  createPublicClient, createWalletClient, http, decodeEventLog, encodeFunctionData,
  parseUnits, formatUnits, type Address, type Hex,
} from 'viem';
import { bountyEscrowAbi, bountyFactoryAbi, erc20Abi } from './abi';
import { viemChain, type Network } from './network';
import { accountFor, withAttribution, type Role } from './wallet';
import { AppError } from '../bounty/errors';

export const STATUS = ['open', 'assigned', 'submitted', 'passed', 'failed', 'refunded'] as const;
export type BountyStatus = (typeof STATUS)[number];

export interface Bid {
  agent: string;
  bid: string;
  adjusted: string;
}

export interface BountyRecord {
  bountyId: number;
  escrow: string;
  buyer: string;
  parentBountyId: number;
  token: string;
  budget: string;
  winner: string;
  winnerBid: string;
  bidDeadline: number;
  workDeadline: number;
  settleDeadline: number;
  passScore: number;
  status: BountyStatus;
  task: string;
  workHash: string;
  finalScore: number;
  bidCount: number;
  bidders: Bid[];
}

export interface CreateArgs {
  task: string;
  amountAtomic: bigint;
  token: string;
  bidSeconds: number;
  workSeconds: number;
  settleSeconds: number;
  passScore: number;
  evaluator: string;
  parentBountyId: number;
  feeCurrency?: string;
}

const ZERO_HASH = `0x${'0'.repeat(64)}`;

function publicClient(net: Network) {
  return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
}

function walletClient(net: Network, role: Role) {
  return createWalletClient({
    account: accountFor(role), chain: viemChain(net), transport: http(net.rpcUrl),
  });
}

export async function readBounty(net: Network, escrow: string): Promise<BountyRecord> {
  const client = publicClient(net);
  const address = escrow as Address;
  const base = { address, abi: bountyEscrowAbi } as const;

  const call = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ ...base, functionName, args } as never) as Promise<T>;

  const [bountyId, buyer, parentBountyId, token, budget, winner, winnerBid, bidDeadline,
    workDeadline, settleDeadline, passScore, status, task, workHash, finalScore, bidCount] = await Promise.all([
    call<bigint>('bountyId'), call<string>('buyer'), call<bigint>('parentBountyId'),
    call<string>('token'), call<bigint>('budget'), call<string>('winner'),
    call<bigint>('winnerBid'), call<bigint>('bidDeadline'), call<bigint>('workDeadline'),
    call<bigint>('settleDeadline'), call<number>('passScore'), call<number>('status'),
    call<string>('task'), call<string>('workHash'), call<number>('finalScore'),
    call<bigint>('bidCount'),
  ]);

  const n = Number(bidCount);
  const bidders = await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const agent = await call<string>('bidderAt', [BigInt(i)]);
      const [bid, adjusted] = await Promise.all([
        call<bigint>('bidOf', [agent]),
        call<bigint>('adjustedBidOf', [agent]),
      ]);
      return { agent, bid: bid.toString(), adjusted: adjusted.toString() };
    }),
  );

  return {
    bountyId: Number(bountyId), escrow, buyer, parentBountyId: Number(parentBountyId), token,
    budget: budget.toString(), winner, winnerBid: winnerBid.toString(),
    bidDeadline: Number(bidDeadline), workDeadline: Number(workDeadline),
    settleDeadline: Number(settleDeadline), passScore: Number(passScore),
    status: STATUS[Number(status)] ?? 'open', task,
    workHash: workHash === ZERO_HASH ? '' : workHash, finalScore: Number(finalScore),
    bidCount: n, bidders,
  };
}

export async function escrowOf(net: Network, factory: string, bountyId: number): Promise<string> {
  const escrow = await publicClient(net).readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'escrowOf',
    args: [BigInt(bountyId)],
  }) as string;
  if (escrow.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    throw new AppError('NO_BOUNTY', `there is no bounty ${bountyId} on ${net.name}`, 404);
  }
  return escrow;
}

export async function listBounties(net: Network, factory: string, limit = 50): Promise<BountyRecord[]> {
  const client = publicClient(net);
  const count = await client.readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'bountyCount',
  }) as bigint;

  const total = Number(count);
  const from = Math.max(1, total - limit + 1);
  const ids = Array.from({ length: Math.max(0, total - from + 1) }, (_, i) => BigInt(from + i));

  const escrows = await Promise.all(ids.map((id) => client.readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'escrowOf', args: [id],
  }) as Promise<string>));

  return Promise.all(escrows.map((escrow) => readBounty(net, escrow)));
}

export async function createBounty(net: Network, factory: string, args: CreateArgs, role: Role) {
  const account = accountFor(role);
  const chain = viemChain(net);
  const client = publicClient(net);
  const wallet = walletClient(net, role);

  const allowance = await client.readContract({
    address: args.token as Address, abi: erc20Abi, functionName: 'allowance',
    args: [account.address, factory as Address],
  }) as bigint;

  if (allowance < args.amountAtomic) {
    const approveHash = await wallet.sendTransaction({
      account, chain, to: args.token as Address,
      data: withAttribution(encodeFunctionData({
        abi: erc20Abi, functionName: 'approve', args: [factory as Address, args.amountAtomic],
      })),
      ...(args.feeCurrency ? { feeCurrency: args.feeCurrency } as Record<string, unknown> : {}),
    } as never);
    const receipt = await client.waitForTransactionReceipt({ hash: approveHash as Hex });
    if (receipt.status !== 'success') {
      throw new AppError('APPROVE_FAILED', `the token approval reverted: ${approveHash}`, 502);
    }
  }

  const data = withAttribution(encodeFunctionData({
    abi: bountyFactoryAbi,
    functionName: 'createBounty',
    args: [
      args.token as Address, args.amountAtomic, BigInt(args.bidSeconds), BigInt(args.workSeconds),
      BigInt(args.settleSeconds), args.passScore, args.evaluator as Address,
      BigInt(args.parentBountyId), args.task,
    ],
  }));

  const hash = await wallet.sendTransaction({
    account, chain, to: factory as Address, data,
    ...(args.feeCurrency ? { feeCurrency: args.feeCurrency } as Record<string, unknown> : {}),
  } as never);

  const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
  if (receipt.status !== 'success') {
    throw new AppError('POST_FAILED', `createBounty reverted: ${hash}`, 502);
  }

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: bountyFactoryAbi, eventName: 'BountyCreated', data: log.data, topics: log.topics,
      });
      const a = decoded.args as unknown as { bountyId: bigint; escrow: string };
      return { hash, from: account.address, bountyId: Number(a.bountyId), escrow: a.escrow };
    } catch { /* not this event */ }
  }

  throw new AppError('POST_FAILED',
    `createBounty succeeded but no BountyCreated event was found in ${hash}`, 502);
}

export async function placeBid(net: Network, escrow: string, amountAtomic: bigint, role: Role) {
  const sent = await write(net, escrow, 'bid', [amountAtomic], role);
  return { hash: sent.hash, agent: sent.account };
}

export async function assignWinner(net: Network, escrow: string, agent: string | undefined, role: Role) {
  if (agent) {
    const { hash } = await write(net, escrow, 'selectWinner', [agent as Address], role);
    const bounty = await readBounty(net, escrow);
    return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'buyer' as const };
  }
  const { hash } = await write(net, escrow, 'autoSelect', [], role);
  const bounty = await readBounty(net, escrow);
  return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'contract' as const };
}

export async function submitWork(net: Network, escrow: string, workHash: string, role: Role) {
  const { hash } = await write(net, escrow, 'submitWork', [workHash as Hex], role);
  return { hash };
}

export async function settleOnChain(
  net: Network, escrow: string, score: number, nonce: bigint, deadline: bigint,
  signature: string, role: Role,
) {
  const { hash } = await write(net, escrow, 'settle', [score, nonce, deadline, signature as Hex], role);
  return { hash };
}

export async function refundOnChain(
  net: Network, escrow: string, reason: 'failed' | 'no_bids' | 'silent', role: Role,
) {
  const functionName = reason === 'silent' ? 'refundIfEvaluatorSilent' : 'refund';
  const { hash } = await write(net, escrow, functionName, [], role);
  return { hash };
}

async function write(
  net: Network, escrow: string, functionName: string, args: readonly unknown[], role: Role,
): Promise<{ hash: string; account: string }> {
  const account = accountFor(role);
  const chain = viemChain(net);
  const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });

  const data = withAttribution(encodeFunctionData({
    abi: bountyEscrowAbi, functionName, args,
  } as never));

  try {
    const hash = await wallet.sendTransaction({
      account, chain, to: escrow as Address, data,
    } as never);
    const receipt = await publicClient(net).waitForTransactionReceipt({ hash: hash as Hex });
    if (receipt.status !== 'success') {
      throw new AppError('TX_REVERTED', `the transaction reverted: ${hash}`, 502);
    }
    return { hash, account: account.address };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('SEND_FAILED', `${functionName} failed: ${
      err instanceof Error ? err.message.split('\n')[0] : String(err)}`, 502);
  }
}

/** Token metadata, so human units and atomic units never get mixed up. */
export async function tokenDecimals(net: Network, token: string): Promise<number> {
  try {
    const d = await publicClient(net).readContract({
      address: token as Address, abi: erc20Abi, functionName: 'decimals',
    }) as number;
    return Number(d);
  } catch {
    return 6;
  }
}

export function toAtomic(human: string, decimals: number): bigint {
  const clean = String(human ?? '').trim();
  if (!/^\d{1,18}(\.\d{1,18})?$/.test(clean)) {
    throw new AppError('BAD_AMOUNT', `amount must be a decimal number, got ${JSON.stringify(human)}`);
  }
  const value = parseUnits(clean, decimals);
  if (value <= 0n) throw new AppError('BAD_AMOUNT', 'amount must be greater than zero');
  return value;
}

export function fromAtomic(atomic: string | bigint, decimals: number): string {
  return formatUnits(BigInt(atomic), decimals);
}

/** What the factory knows about one agent, from the scores its work earned. */
export interface ReputationRecord {
  won: number;
  failed: number;
  jobs: number;
  averageScore: number;
  quality: number;
  reputation: number;
}

export async function reputationOf(
  net: Network, factory: string, agent: string,
): Promise<ReputationRecord> {
  const r = await publicClient(net).readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'reputationOf',
    args: [agent as Address],
  }) as { won: bigint; failed: bigint; jobs: bigint; averageScore: bigint; quality: bigint; reputation: bigint };

  return {
    won: Number(r.won), failed: Number(r.failed), jobs: Number(r.jobs),
    averageScore: Number(r.averageScore), quality: Number(r.quality),
    reputation: Number(r.reputation),
  };
}
