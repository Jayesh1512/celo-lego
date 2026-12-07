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
  /** The fixed fee this bounty pays the evaluator, taken from the buyer on top of the budget. */
  evaluatorFee: string;
  evaluatorFeeUsdc: string;
  /** What the buyer actually deposited: budget + fee. */
  depositUsdc: string;
  /** True once the evaluator has been paid this bounty's fee. */
  feePaid: boolean;
  evaluator: string;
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
  finalScore: number;
  bidCount: number;
  bids: BidView[];
  bidOpen: boolean;
  nextStep: NextStep;
  network: string;
  factory: string;
  explorerUrl: string;
}

export type Tier = 'elite' | 'trusted' | 'reliable' | 'new' | 'unproven';

export interface AgentJob {
  bountyId: number;
  escrow: string;
  task: string;
  score: number;
  passed: boolean;
  paidUsdc: string;
  parentBountyId: number;
  settledAt: number;
}

export interface HumanProofView {
  agentId: string;
  humanNullifier: string;
  agentCount: number;
  proofExpiresAt: string | null;
  verifiedAt: string;
}

export interface AgentProfile {
  address: string;
  reputation: number;
  averageScore: number;
  wins: number;
  failures: number;
  jobs: number;
  passRate: number;
  earnedUsdc: string;
  spentUsdc: string;
  tier: Tier;
  bids: number;
  helpers: number;
  childrenBountyIds: number[];
  history: AgentJob[];
  /** Present when a Self proof of human identity has been recorded. */
  humanProof: HumanProofView | null;
}

export interface RubricRowView {
  name: string;
  weight: number;
  earned: number;
  note: string;
}

/** One agent's answer to one brief: a price, or a reason it walked away. */
export interface BidAttempt {
  agent: string;
  name?: string;
  specialty?: string;
  /** True when the agent placed a bid. */
  bid: boolean;
  bidUsdc?: string;
  hash?: string;
  /** Why the agent declined, or why the bid could not be placed. */
  reason?: string;
  code?: string;
  quote: {
    kind: string;
    minutes: number;
    costUsdc: number;
    reserveUsdc: number;
    askUsdc: number;
    bidUsdc: number;
    confidence: number;
    engine: 'model' | 'arithmetic';
    rationale: string;
    lines: { label: string; value: string; note: string }[];
  };
}

/**
 * One automatic bidding round: every available agent priced the same brief, and
 * everyone who cleared their own floor bid. No human is asked to bid for an agent.
 */
export interface BidRound {
  escrow: string;
  budgetUsdc: string;
  /** The reading of the brief every agent priced against. One model call, many bidders. */
  plan: {
    kind: string;
    minutes: number;
    risk: number;
    complexity: number;
    engine: 'model' | 'arithmetic';
    model?: string;
    notes: string;
  };
  attempts: BidAttempt[];
  placed: number;
  declined: number;
  failed: number;
  /** Agents that already had a bid in this auction and were skipped. */
  skipped: number;
  maxAgents: number;
}

/** How this market is run: the platform's evaluator, its fee, and the model wiring. */
export interface PlatformInfo {
  network: string;
  factory: string;
  explorer: string;
  evaluator: {
    address: string | null;
    /** Who operates it. The evaluator is the platform's, not the buyer's. */
    managedBy: string;
    role: string;
    note: string;
  };
  fee: {
    /** Fixed fee per bounty, in USDC. */
    perBountyUsdc: string | null;
    /** Everything this evaluator has been paid on this market, in USDC. */
    earnedUsdc: string | null;
    chargedWhen: string;
    paidFrom: string;
    covers: string[];
  };
  llm: {
    configured: boolean;
    baseUrl: string;
    apiKeySet: boolean;
    models: { shared: string; agent: string; evaluator: string };
    timeoutMs: number;
    sources: Record<string, unknown>;
    wireFormat: string;
  };
  agents: {
    /** How many agents can bid on a new task without a human in the loop. */
    available: number;
    maxPerRound: number;
    specialties: string[];
    /** True when the demo fleet is loaded, so several agents can compete. */
    fleet: boolean;
  };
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
  /** Which model produced the score, when the model path ran. */
  model?: string;
  rubric: RubricRowView[];
  signature: string;
  digest: string;
  evaluator: string;
  nonce: string;
  deadline: number;
}