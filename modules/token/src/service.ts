import { UsageError } from './errors';
import { Logger } from './log';
import { resolveNetwork, resolveToken } from './network';
import type { TokenGateway } from './ports';
import type { ApproveInput, ApproveOutput, RunInput, RunOutput,
             TransferInput, TransferOutput } from './wire';
import { ViemTokenGateway, parseUnits } from './adapters';
import { attributionCode } from './wallet';

export function buildService(log: Logger) { return new TaskService(new ViemTokenGateway(), log); }

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export class TaskService {
  constructor(private readonly tokens: TokenGateway, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    const token = resolveToken(payload.token, net);
    this.log.info('reading token', { token, network: net.name });
    const info = await this.tokens.info(net, token);

    let balance = null;
    if (payload.address) {
      if (!ADDRESS.test(payload.address)) {
        throw new UsageError('BAD_INPUT', `address must be a 0x address, got ${JSON.stringify(payload.address)}`);
      }
      balance = (await this.tokens.balance(net, token, payload.address)).toString();
    }
    return { token, name: info.name, symbol: info.symbol, decimals: info.decimals,
             balance, network: net.name };
  }

  async transfer(payload: TransferInput): Promise<TransferOutput> {
    const net = resolveNetwork(payload.network);
    const token = resolveToken(payload.token, net);
    if (!ADDRESS.test(String(payload.to ?? ''))) {
      throw new UsageError('BAD_INPUT', `to must be a 0x address, got ${JSON.stringify(payload.to)}`);
    }
    const info = await this.tokens.info(net, token);
    let amountRaw: bigint;
    try {
      amountRaw = parseUnits(String(payload.amount ?? ''), info.decimals);
    } catch {
      throw new UsageError('BAD_INPUT', `amount must be a decimal string, got ${JSON.stringify(payload.amount)}`);
    }
    this.log.info('sending token', { token, to: payload.to, raw: amountRaw.toString() });
    const hash = await this.tokens.send(net, token, payload.to as string, amountRaw);
    const status = await this.tokens.wait(net, hash);
    return { hash, token, to: String(payload.to), amountRaw: amountRaw.toString(),
             decimals: info.decimals, network: net.name,
             explorerUrl: `${net.explorer}/tx/${hash}`, attributionTag: attributionCode(), status };
  }

  async approve(payload: ApproveInput): Promise<ApproveOutput> {
    const net = resolveNetwork(payload.network);
    const token = resolveToken(payload.token, net);
    if (!ADDRESS.test(String(payload.spender ?? ''))) {
      throw new UsageError('BAD_INPUT', `spender must be a 0x address, got ${JSON.stringify(payload.spender)}`);
    }
    const info = await this.tokens.info(net, token);
    const amountRaw = parseUnits(String(payload.amount ?? ''), info.decimals);
    const hash = await this.tokens.approve(net, token, payload.spender as string, amountRaw);
    const status = await this.tokens.wait(net, hash);
    return { hash, token, spender: String(payload.spender), amountRaw: amountRaw.toString(),
             network: net.name, explorerUrl: `${net.explorer}/tx/${hash}`, status };
  }
}
