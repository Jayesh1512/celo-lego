/**
 * The escrow contract, as this application needs it.
 *
 * Everything here is chain I/O: encode a call, send it, decode what came back.
 * No decision lives in this file. Who wins, whether the work passes, and when money
 * moves are decided in `lib/bounty` and enforced by the contract itself.
 */
import {
  createPublicClient, createWalletClient, http, decodeEventLog, encodeFunctionData,
  parseUnits, formatUnits, formatEther, type Address, type Hex,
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
  /** The fixed fee this bounty pays the evaluator, in atomic token units. */
  evaluatorFee: string;
  /** True once the evaluator has been paid. */
  feePaid: boolean;
  evaluator: string;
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

/**
 * Fail with the real reason when a wallet cannot pay for its own call.
 *
 * A Celo node answers `eth_estimateGas` from an account without enough CELO with
 * "execution reverted for an unknown reason", which reads like a contract bug and
 * sent me chasing one. It is a balance problem, so say that, with the number.
 */
async function requireGas(
  client: ReturnType<typeof publicClient>, address: Address, data: Hex, to: Address, role: string,
): Promise<void> {
  const [have, price] = await Promise.all([
    client.getBalance({ address }),
    client.getGasPrice().catch(() => 0n),
  ]);
  // 300k covers the widest call here (settle, which records the outcome on the factory).
  const need = (price || 1_000_000_000n) * 300_000n;
  if (have >= need) return;
  throw new AppError('INSUFFICIENT_GAS',
    `the ${role} wallet ${address} holds ${formatEther(have)} CELO and this call needs about `
    + `${formatEther(need)} CELO for gas; fund it, then retry`, 402);
}

function publicClient(net: Network) {
  return createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
}

function walletClient(net: Network, role: string) {
  return createWalletClient({
    account: accountFor(role), chain: viemChain(net), transport: http(net.rpcUrl),
  });
}

/**
 * Wait until the node's head is past a block we already have a receipt for.
 *
 * A load-balanced public RPC answers `latest` from a node that may be one block
 * behind the one that mined our write. Every read after a write then sees the state
 * from before it: `submitWork` succeeds and `evaluate` answers "not submitted". The
 * receipt is proof the block exists; this waits until the same endpoint will serve
 * it, which is what makes write-then-read safe on a real network.
 */
async function awaitHead(
  client: ReturnType<typeof publicClient>, blockNumber: bigint, attempts = 40,
): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const head = await client.getBlockNumber();
      if (head > blockNumber) return;
    } catch { /* node busy; try again */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * A public RPC can serve a block before it serves the code that block created, so a
 * read taken the instant `createBounty` is mined returns `0x` and viem reports
 * "returned no data". Wait for the code to exist before reading.
 */
async function waitForCode(
  client: ReturnType<typeof publicClient>, address: Address, attempts = 8,
): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const code = await client.getCode({ address });
      if (code && code !== '0x') return;
    } catch { /* the node is behind; try again */ }
    await new Promise((resolve) => setTimeout(resolve, 300 * (i + 1)));
  }
}

export async function readBounty(net: Network, escrow: string): Promise<BountyRecord> {
  const client = publicClient(net);
  const address = escrow as Address;
  await waitForCode(client, address);
  // The same lag can hit a single field on a read-heavy public node, so one retry
  // with a pause is honest: the chain is fine, the view is stale.
  try {
    return await readBountyOnce(client, address, net, escrow);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return readBountyOnce(client, address, net, escrow);
  }
}

async function readBountyOnce(
  client: ReturnType<typeof publicClient>, address: Address, net: Network, escrow: string,
): Promise<BountyRecord> {
  const base = { address, abi: bountyEscrowAbi } as const;

  const call = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ ...base, functionName, args } as never) as Promise<T>;

  const [bountyId, buyer, parentBountyId, token, budget, evaluatorFee, feePaid, evaluator, winner,
    winnerBid, bidDeadline, workDeadline, settleDeadline, passScore, status, task, workHash,
    finalScore, bidCount] = await Promise.all([
    call<bigint>('bountyId'), call<string>('buyer'), call<bigint>('parentBountyId'),
    call<string>('token'), call<bigint>('budget'), call<bigint>('evaluatorFee'),
    call<boolean>('feePaid'), call<string>('evaluator'),
    call<string>('winner'),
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
    budget: budget.toString(), evaluatorFee: evaluatorFee.toString(), feePaid,
    evaluator, winner, winnerBid: winnerBid.toString(),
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

/** The fixed fee this market pays its evaluator for every bounty, in atomic units. */
export async function evaluatorFeeOf(net: Network, factory: string): Promise<bigint> {
  return await publicClient(net).readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'evaluatorFee',
  }) as bigint;
}

/** Everything the market has paid one evaluator, in atomic units. */
export async function evaluatorEarnedOf(
  net: Network, factory: string, evaluator: string,
): Promise<bigint> {
  return await publicClient(net).readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'evaluatorEarned',
    args: [evaluator as Address],
  }) as bigint;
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

export async function createBounty(net: Network, factory: string, args: CreateArgs, role: string) {
  const account = accountFor(role);
  const chain = viemChain(net);
  const client = publicClient(net);
  const wallet = walletClient(net, role);

  // The buyer deposits the budget plus this market's fixed evaluator fee. The fee is
  // the factory's, not the buyer's, so it is read here rather than passed in: a
  // caller cannot under-fund the escrow by quoting a smaller fee than the market's.
  const fee = await evaluatorFeeOf(net, factory);
  const deposit = args.amountAtomic + fee;

  const allowance = await client.readContract({
    address: args.token as Address, abi: erc20Abi, functionName: 'allowance',
    args: [account.address, factory as Address],
  }) as bigint;

  if (allowance < deposit) {
    const approveHash = await wallet.sendTransaction({
      account, chain, to: args.token as Address,
      data: withAttribution(encodeFunctionData({
        abi: erc20Abi, functionName: 'approve', args: [factory as Address, deposit],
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

  await requireGas(client, account.address, data, factory as Address, 'buyer');

  const hash = await wallet.sendTransaction({
    account, chain, to: factory as Address, data,
    ...(args.feeCurrency ? { feeCurrency: args.feeCurrency } as Record<string, unknown> : {}),
  } as never);

  const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
  if (receipt.status !== 'success') {
    throw new AppError('POST_FAILED', `createBounty reverted: ${hash}`, 502);
  }
  await awaitHead(client, receipt.blockNumber);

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

export async function placeBid(net: Network, escrow: string, amountAtomic: bigint, role: string) {
  const sent = await write(net, escrow, 'bid', [amountAtomic], role);
  return { hash: sent.hash, agent: sent.account };
}

export async function assignWinner(net: Network, escrow: string, agent: string | undefined, role: string) {
  if (agent) {
    const { hash } = await write(net, escrow, 'selectWinner', [agent as Address], role);
    const bounty = await readBounty(net, escrow);
    return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'buyer' as const };
  }
  const { hash } = await write(net, escrow, 'autoSelect', [], role);
  const bounty = await readBounty(net, escrow);
  return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'contract' as const };
}

export async function submitWork(net: Network, escrow: string, workHash: string, role: string) {
  const { hash } = await write(net, escrow, 'submitWork', [workHash as Hex], role);
  return { hash };
}

export async function settleOnChain(
  net: Network, escrow: string, score: number, nonce: bigint, deadline: bigint,
  signature: string, role: string,
) {
  const { hash } = await write(net, escrow, 'settle', [score, nonce, deadline, signature as Hex], role);
  return { hash };
}

export async function refundOnChain(
  net: Network, escrow: string, reason: 'failed' | 'no_bids' | 'silent', role: string,
) {
  const functionName = reason === 'silent' ? 'refundIfEvaluatorSilent' : 'refund';
  const { hash } = await write(net, escrow, functionName, [], role);
  return { hash };
}

async function write(
  net: Network, escrow: string, functionName: string, args: readonly unknown[], role: string,
): Promise<{ hash: string; account: string }> {
  const account = accountFor(role);
  const chain = viemChain(net);
  const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });

  const data = withAttribution(encodeFunctionData({
    abi: bountyEscrowAbi, functionName, args,
  } as never));

  await requireGas(publicClient(net), account.address, data, escrow as Address, role);

  try {
    const hash = await wallet.sendTransaction({
      account, chain, to: escrow as Address, data,
    } as never);
    const client = publicClient(net);
    const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
    if (receipt.status !== 'success') {
      throw new AppError('TX_REVERTED', `the transaction reverted: ${hash}`, 502);
    }
    await awaitHead(client, receipt.blockNumber);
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
  reputation: number;
}

export async function reputationOf(
  net: Network, factory: string, agent: string,
): Promise<ReputationRecord> {
  const r = await publicClient(net).readContract({
    address: factory as Address, abi: bountyFactoryAbi, functionName: 'reputationOf',
    args: [agent as Address],
  }) as { won: bigint; failed: bigint; jobs: bigint; averageScore: bigint; reputation: bigint };

  return {
    won: Number(r.won), failed: Number(r.failed), jobs: Number(r.jobs),
    averageScore: Number(r.averageScore), reputation: Number(r.reputation),
  };
}
