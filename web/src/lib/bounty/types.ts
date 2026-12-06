/** Shapes shared by the server and the pages. No chain imports, so the browser can use them. */

export interface BidView {
  agent: string;
  bid: string;
  adjusted: string;
  bidUsdc: string;
  adjustedUsdc: string;
}

export type NextStep = 'bid' | 'assign' | 'submit' | 'evaluate' | 'settle' | 'refund' | 'done';

export type BountyStatus = 'open' | 'assigned' | 'submitted' | 'passed' | 'failed' | 'refunded';

export interface BountyView {
  bountyId: number;
  escrow: string;
  buyer: string;
  parentBountyId: number;
  token: string;
  tokenSymbol: string;
  budget: string;
  budgetUsdc: string;
  winner: string;
  winnerBid: string;
  winnerBidUsdc: string;
  bidDeadline: number;
  workDeadline: number;
  settleDeadline: number;
  passScore: number;
  status: BountyStatus;
  task: string;
  workHash: string;
  bidCount: number;
  bids: BidView[];
  bidOpen: boolean;
  nextStep: NextStep;
  network: string;
  factory: string;
  explorerUrl: string;
}

export interface RubricRowView {
  name: string;
  weight: number;
  earned: number;
  note: string;
}

export interface Evaluation {
  escrow: string;
  bountyId: number;
  workHash: string;
  score: number;
  passed: boolean;
  passScore: number;
  rationale: string;
  engine: 'llm' | 'deterministic';
  rubric: RubricRowView[];
  signature: string;
  digest: string;
  evaluator: string;
  nonce: string;
  deadline: number;
}