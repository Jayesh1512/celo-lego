import { formatEther } from 'viem';
import { ViemFeeReader } from './adapters';
import { Logger } from './log';
import { resolveNetwork } from './network';
import type { FeeReader } from './ports';
import type { RunInput, RunOutput } from './wire';

const TRANSFER_GAS = 21000n;

export function buildService(log: Logger) { return new TaskService(new ViemFeeReader(), log); }

export class TaskService {
  constructor(private readonly reader: FeeReader, private readonly log: Logger) {}

  async run(payload: RunInput): Promise<RunOutput> {
    const net = resolveNetwork(payload.network);
    this.log.info('reading fees', { network: net.name });
    const fees = await this.reader.fees(net);
    const cost = (fees.maxFeePerGas ?? fees.gasPrice) * TRANSFER_GAS;
    return {
      network: net.name,
      baseFeePerGas: fees.baseFeePerGas === null ? null : fees.baseFeePerGas.toString(),
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas === null ? null : fees.maxPriorityFeePerGas.toString(),
      maxFeePerGas: fees.maxFeePerGas === null ? null : fees.maxFeePerGas.toString(),
      gasPrice: fees.gasPrice.toString(),
      estimatedTransferCostWei: cost.toString(),
      estimatedTransferCostCelo: formatEther(cost),
    };
  }
}
