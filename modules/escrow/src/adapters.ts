/**
 * The chain, as the escrow service needs it.
 *
 * Every write goes out as a plain transaction carrying the attribution suffix on
 * its calldata. That suffix is the only thing the hackathon credits, and it
 * cannot be added after the fact, so it is applied here and nowhere else.
 */
import {
  createPublicClient, createWalletClient, http, decodeEventLog, encodeFunctionData,
  parseUnits, formatUnits, type Address, type Hex,
} from 'viem';
import { erc20Abi, bountyFactoryAbi, bountyEscrowAbi } from './abi';
import { LegoError } from './errors';
import { factoryAddress } from './factory';
import { viemChain, type Network } from './network';
import type { EscrowChain, BountyCreated, BountyRecord, PostArgs, SentWrite } from './ports';
import { accountFromEnv, withAttribution } from './wallet';

const STATUS = ['open', 'assigned', 'submitted', 'passed', 'failed', 'refunded'] as const;
const ZERO = '0x0000000000000000000000000000000000000000';

export class ViemEscrowChain implements EscrowChain {
  async read(net: Network, escrow: string): Promise<BountyRecord> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    const address = escrow as Address;
    const base = { address, abi: bountyEscrowAbi } as const;

    const call = <T>(functionName: string, args: readonly unknown[] = []) =>
      client.readContract({ ...base, functionName, args } as never) as Promise<T>;

    const [bountyId, buyer, parentBountyId, token, budget, winner, winnerBid, bidDeadline,
      workDeadline, settleDeadline, passScore, status, task, workHash, bidCount] = await Promise.all([
      call<bigint>('bountyId'), call<string>('buyer'), call<bigint>('parentBountyId'),
      call<string>('token'), call<bigint>('budget'), call<string>('winner'),
      call<bigint>('winnerBid'), call<bigint>('bidDeadline'), call<bigint>('workDeadline'),
      call<bigint>('settleDeadline'), call<number>('passScore'), call<number>('status'),
      call<string>('task'), call<string>('workHash'), call<bigint>('bidCount'),
    ]);

    const n = Number(bidCount);
    const indexes = Array.from({ length: n }, (_, i) => i);
    const bidders = await Promise.all(
      indexes.map(async (i) => {
        const agent = await call<string>('bidderAt', [BigInt(i)]);
        const [bid, adjusted] = await Promise.all([
          call<bigint>('bidOf', [agent]),
          call<bigint>('adjustedBidOf', [agent]),
        ]);
        return { agent, bid: bid.toString(), adjusted: adjusted.toString() };
      }),
    );

    return {
      bountyId: Number(bountyId),
      escrow,
      buyer,
      parentBountyId: Number(parentBountyId),
      token,
      budget: budget.toString(),
      winner,
      winnerBid: winnerBid.toString(),
      bidDeadline: Number(bidDeadline),
      workDeadline: Number(workDeadline),
      settleDeadline: Number(settleDeadline),
      passScore: Number(passScore),
      status: STATUS[Number(status)] ?? 'open',
      task,
      workHash: workHash === `0x${'0'.repeat(64)}` ? '' : workHash,
      bidCount: n,
      bidders,
    };
  }

  async list(net: Network, factory: string, limit: number): Promise<BountyRecord[]> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    const count = await client.readContract({
      address: factory as Address, abi: bountyFactoryAbi, functionName: 'bountyCount',
    }) as bigint;

    const total = Number(count);
    const from = Math.max(1, total - limit + 1);
    const ids = Array.from({ length: Math.max(0, total - from + 1) }, (_, i) => BigInt(from + i));

    const escrows = await Promise.all(
      ids.map((id) => client.readContract({
        address: factory as Address, abi: bountyFactoryAbi, functionName: 'escrowOf', args: [id],
      }) as Promise<string>),
    );

    return Promise.all(escrows.map((escrow) => this.read(net, escrow)));
  }

  async post(net: Network, factory: string, args: PostArgs): Promise<BountyCreated> {
    const account = accountFromEnv();
    const chain = viemChain(net);
    const publicClient = createPublicClient({ chain, transport: http(net.rpcUrl) });
    const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });

    const allowance = await publicClient.readContract({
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
      const receipt = await publicClient.waitForTransactionReceipt({ hash: approveHash as Hex });
      if (receipt.status !== 'success') {
        throw new LegoError('APPROVE_FAILED', `the token approval reverted: ${approveHash}`);
      }
    }

    const data = withAttribution(encodeFunctionData({
      abi: bountyFactoryAbi,
      functionName: 'createBounty',
      args: [
        args.token as Address,
        args.amountAtomic,
        BigInt(args.bidSeconds),
        BigInt(args.workSeconds),
        BigInt(args.settleSeconds),
        args.passScore,
        args.evaluator as Address,
        BigInt(args.parentBountyId),
        args.task,
      ],
    }));

    const hash = await wallet.sendTransaction({
      account, chain, to: factory as Address, data,
      ...(args.feeCurrency ? { feeCurrency: args.feeCurrency } as Record<string, unknown> : {}),
    } as never);

    const receipt = await publicClient.waitForTransactionReceipt({ hash: hash as Hex });
    if (receipt.status !== 'success') {
      throw new LegoError('POST_FAILED', `createBounty reverted: ${hash}`);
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

    throw new LegoError('POST_FAILED',
      `createBounty succeeded but no BountyCreated event was found in ${hash}`);
  }

  async bid(net: Network, escrow: string, amountAtomic: bigint, feeCurrency?: string): Promise<SentWrite> {
    const { hash, account } = await this.write(net, escrow, 'bid', [amountAtomic], feeCurrency);
    return { hash, agent: account };
  }

  async assign(net: Network, escrow: string, agent: string | undefined, feeCurrency?: string) {
    if (agent) {
      const { hash } = await this.write(net, escrow, 'selectWinner', [agent as Address], feeCurrency);
      const bounty = await this.read(net, escrow);
      return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'buyer' as const };
    }
    const account = accountFromEnv();
    const chain = viemChain(net);
    const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });
    const hash = await wallet.sendTransaction({
      account, chain, to: escrow as Address,
      data: withAttribution(encodeFunctionData({ abi: bountyEscrowAbi, functionName: 'autoSelect' })),
      ...(feeCurrency ? { feeCurrency } as Record<string, unknown> : {}),
    } as never);
    await this.wait(net, hash);
    const bounty = await this.read(net, escrow);
    return { hash, winner: bounty.winner, winnerBid: bounty.winnerBid, selection: 'contract' as const };
  }

  async submit(net: Network, escrow: string, workHash: string, feeCurrency?: string) {
    const { hash } = await this.write(net, escrow, 'submitWork', [workHash as Hex], feeCurrency);
    return { hash };
  }

  async settle(
    net: Network, escrow: string, score: number, nonce: bigint, deadline: bigint,
    signature: string, feeCurrency?: string,
  ) {
    const { hash } = await this.write(
      net, escrow, 'settle', [score, nonce, deadline, signature as Hex], feeCurrency,
    );
    return { hash };
  }

  async refund(
    net: Network, escrow: string, reason: 'failed' | 'no_bids' | 'silent', feeCurrency?: string,
  ) {
    const functionName = reason === 'silent' ? 'refundIfEvaluatorSilent' : 'refund';
    const { hash } = await this.write(net, escrow, functionName, [], feeCurrency);
    return { hash };
  }

  async state(net: Network, escrow: string) {
    const bounty = await this.read(net, escrow);
    return {
      status: bounty.status, winner: bounty.winner, winnerBid: bounty.winnerBid,
      balance: bounty.budget === '0' ? '0' : bounty.budget,
    };
  }

  // ---------------------------------------------------------------- helpers

  private async write(
    net: Network, escrow: string, functionName: string, args: readonly unknown[],
    feeCurrency?: string,
  ): Promise<{ hash: string; account: string }> {
    const account = accountFromEnv();
    const chain = viemChain(net);
    const wallet = createWalletClient({ account, chain, transport: http(net.rpcUrl) });

    const data = withAttribution(encodeFunctionData({
      abi: bountyEscrowAbi, functionName, args,
    } as never));

    try {
      const hash = await wallet.sendTransaction({
        account, chain, to: escrow as Address, data,
        ...(feeCurrency ? { feeCurrency } as Record<string, unknown> : {}),
      } as never);
      await this.wait(net, hash);
      return { hash, account: account.address };
    } catch (err) {
      throw new LegoError('SEND_FAILED', `${functionName} failed: ${
        err instanceof Error ? err.message : String(err)}`, { retryable: false });
    }
  }

  private async wait(net: Network, hash: string): Promise<void> {
    const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
    const receipt = await client.waitForTransactionReceipt({ hash: hash as Hex });
    if (receipt.status !== 'success') {
      throw new LegoError('TX_REVERTED', `the transaction reverted: ${hash}`);
    }
  }
}

/** Token metadata, so human units and atomic units never get mixed up. */
export async function tokenDecimals(net: Network, token: string): Promise<number> {
  const client = createPublicClient({ chain: viemChain(net), transport: http(net.rpcUrl) });
  try {
    const d = await client.readContract({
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
    throw new LegoError('BAD_AMOUNT', `amount must be a decimal number, got ${JSON.stringify(human)}`);
  }
  const value = parseUnits(clean, decimals);
  if (value <= 0n) throw new LegoError('BAD_AMOUNT', 'amount must be greater than zero');
  return value;
}

export function fromAtomic(atomic: string, decimals: number): string {
  return formatUnits(BigInt(atomic), decimals);
}

export { ZERO };