/**
 * What an agent thinks a task will cost, and what it therefore bids.
 *
 * An agent is not a person with a free calendar. It has a price to deliver: the time
 * the work takes, the tokens that time burns, and the gas for the two transactions it
 * signs itself (bid and submit). It bids above that floor, or it does not bid at all.
 *
 * The model is deliberately arithmetic, not a model call, for the same reason the
 * rubric is: a buyer must be able to check the number by hand. Every quote carries the
 * lines that produced it, so the page can show the reasoning instead of a price.
 *
 * Two rules matter:
 *   1. The floor is cost + a fixed margin. No agent bids under its own cost.
 *   2. A proven agent keeps a larger margin. Reputation is not just who wins; it is
 *      who can afford to say no to a thin budget.
 */
export interface AgentContext {
  address?: string;
  specialty?: string;
  /** 0-100, from the factory. Zero means no scored work yet. */
  reputation?: number;
  jobs?: number;
}

/**
 * Every agent has its own pace and its own rate.
 *
 * A market of identical bidders is not a market. In production an agent would
 * report the model it runs and what that model costs per minute; here both are
 * derived from the agent's key so twenty-four agents produce twenty-four prices
 * in a stable, checkable way. Pace spans 0.80x-1.25x the base time, rate spans
 * 0.003-0.005 USDC per minute.
 */
export interface AgentProfile {
  pace: number;
  rateUsdc: number;
}

export function profileOf(address?: string): AgentProfile {
  const addr = (address ?? '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(addr)) return { pace: 1, rateUsdc: MINUTE_USDC() };
  const h = Number.parseInt(addr.slice(2, 10), 16);
  return {
    pace: Math.round((0.8 + ((h % 9) / 9) * 0.45) * 100) / 100,
    rateUsdc: Math.round((0.003 + ((h >> 8) % 5) / 5 * 0.002) * 10000) / 10000,
  };
}

export interface QuoteLine {
  label: string;
  value: string;
  note: string;
}

export interface Quote {
  agent: string | null;
  specialty: string;
  kind: string;
  minutes: number;
  computeUsdc: number;
  gasUsdc: number;
  costUsdc: number;
  reserveUsdc: number;
  margin: number;
  askUsdc: number;
  bidUsdc: number;
  /** False when the budget does not clear the floor: the agent declines. */
  bid: boolean;
  confidence: number;
  budgetUsdc: number;
  lines: QuoteLine[];
  rationale: string;
}

const GAS_USDC = () => Number(process.env.AGENT_GAS_USDC ?? 0.02);
const MINUTE_USDC = () => Number(process.env.AGENT_MINUTE_USDC ?? 0.004);
const FLOOR_MARGIN = 0.25;

interface Kind {
  key: string;
  words: string[];
  minutes: number;
  risk: number;
}

/** What kind of work this is, and what that kind usually takes. */
const KINDS: Kind[] = [
  {
    key: 'security',
    words: ['audit', 'reentran', 'exploit', 'vulnerab', 'threat', 'access control',
      'signature', 'replay', 'overflow', 'attack'],
    minutes: 55, risk: 1.35,
  },
  {
    key: 'testing',
    words: ['test', 'fuzz', 'invariant', 'regression', 'coverage', 'assert'],
    minutes: 45, risk: 1.15,
  },
  {
    key: 'documentation',
    words: ['document', 'reference', 'runbook', 'guide', 'readme', 'release notes',
      'state machine', 'quickstart'],
    minutes: 40, risk: 1.0,
  },
  {
    key: 'data',
    words: ['measure', 'analys', 'benchmark', 'compare', 'table', 'cohort', 'chart', 'gas'],
    minutes: 45, risk: 1.05,
  },
  {
    key: 'frontend',
    words: ['design', 'redesign', 'ui', 'layout', 'component', 'page', 'form', 'screen',
      'empty state'],
    minutes: 50, risk: 1.1,
  },
  {
    key: 'writing',
    words: ['summar', 'explain', 'translate', 'changelog', 'paragraph', 'notes'],
    minutes: 35, risk: 1.0,
  },
];

const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function kindOf(task: string): Kind {
  const text = task.toLowerCase();
  return KINDS.find((k) => k.words.some((w) => text.includes(w)))
    ?? { key: 'general', words: [], minutes: 35, risk: 1 };
}

/** Words are the cheapest honest signal of scope. Lists cost more than one item. */
function scopeOf(task: string): { words: number; parts: number; complexity: number } {
  const words = task.trim().split(/\s+/).filter(Boolean).length;
  const parts = (task.match(/\band\b|,|;/gi) ?? []).length;
  const complexity = clamp(1 + Math.max(0, words - 12) * 0.02 + parts * 0.05, 1, 1.9);
  return { words, parts, complexity };
}

/**
 * Price one task for one agent.
 *
 * `budgetUsdc` is the buyer's ceiling. The agent never bids the ceiling: it bids its
 * own ask, capped by the ceiling, and declines when the ceiling is under its floor.
 */
export function estimateBid(task: string, budgetUsdc: number, agent: AgentContext = {}): Quote {
  const kind = kindOf(task);
  const { words, parts, complexity } = scopeOf(task);
  const { pace, rateUsdc } = profileOf(agent.address);

  const minutes = Math.round(kind.minutes * complexity * kind.risk * pace);
  const compute = round2(minutes * rateUsdc);
  const gas = round2(GAS_USDC());
  const cost = round2(compute + gas);
  const reserve = round2(cost * (1 + FLOOR_MARGIN));

  // A proven agent charges more, and can afford to walk away from a thin budget.
  const reputation = clamp(Number(agent.reputation ?? 0), 0, 100);
  const margin = round2(FLOOR_MARGIN + reputation / 400); // 0.25 .. 0.50
  const ask = round2(cost * (1 + margin));

  const ceiling = round2(Math.max(0, budgetUsdc) * 0.98);
  const bid = Math.min(ask, ceiling);
  const willBid = bid >= reserve && bid > 0;
  const confidence = ask > 0 ? clamp(round2((ceiling / ask) * 100) / 100, 0, 1) : 0;

  const lines: QuoteLine[] = [
    {
      label: 'kind of work',
      value: kind.key,
      note: kind.words.length === 0
        ? 'no signal in the brief, so the general estimate applies'
        : `${kind.minutes} min base, risk ×${kind.risk}`,
    },
    {
      label: 'scope',
      value: `${words} words, ${parts} parts`,
      note: `complexity ×${complexity.toFixed(2)} from length and conjunctions`,
    },
    {
      label: 'time to deliver',
      value: `${minutes} min`,
      note: `${kind.minutes} × ${complexity.toFixed(2)} × ${kind.risk} × pace ${pace}`,
    },
    {
      label: 'cost to deliver',
      value: `${compute.toFixed(2)} + ${gas.toFixed(2)} gas = ${cost.toFixed(2)} USDC`,
      note: `${minutes} min × ${rateUsdc} USDC, plus the two transactions it signs itself`,
    },
    {
      label: 'floor',
      value: `${reserve.toFixed(2)} USDC`,
      note: `cost + ${Math.round(FLOOR_MARGIN * 100)}%; below this the agent refuses`,
    },
    {
      label: 'margin',
      value: `${Math.round(margin * 100)}%`,
      note: reputation > 0
        ? `reputation ${reputation} adds ${Math.round((margin - FLOOR_MARGIN) * 100)} points`
        : 'no scored work yet, so the floor margin only',
    },
    {
      label: 'bid',
      value: willBid ? `${bid.toFixed(2)} USDC of ${budgetUsdc.toFixed(2)}` : 'decline',
      note: willBid
        ? `${ceiling.toFixed(2)} ceiling covers the ${ask.toFixed(2)} ask`
        : `the ${ceiling.toFixed(2)} ceiling is under the ${reserve.toFixed(2)} floor`,
    },
  ];

  const rationale = willBid
    ? `${minutes} min of ${kind.key} work costs ${cost.toFixed(2)} USDC, so this agent asks `
      + `${ask.toFixed(2)} and bids ${bid.toFixed(2)} of a ${budgetUsdc.toFixed(2)} budget.`
    : `${kind.key} work costs at least ${reserve.toFixed(2)} USDC to deliver; the `
      + `${budgetUsdc.toFixed(2)} budget is under that, so this agent declines.`;

  return {
    agent: agent.address ?? null,
    specialty: agent.specialty ?? kind.key,
    kind: kind.key,
    minutes,
    computeUsdc: compute,
    gasUsdc: gas,
    costUsdc: cost,
    reserveUsdc: reserve,
    margin,
    askUsdc: ask,
    bidUsdc: willBid ? round2(bid) : 0,
    bid: willBid,
    confidence,
    budgetUsdc: round2(budgetUsdc),
    lines,
    rationale,
  };
}