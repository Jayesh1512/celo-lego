/**
 * The product's defaults and its entry checks.
 *
 * The chain enforces the hard rules. This file enforces the soft ones — what a
 * sensible task looks like before we spend gas on it — and keeps them in one place so
 * the API, the MCP door and the pages cannot disagree.
 */
import { AppError } from './errors';
import type { BountyRecord } from '../chain/escrow';

export const DEFAULTS = {
  passScore: 70,
  bidMinutes: 60,
  workMinutes: 120,
  settleMinutes: 60,
  budgetUsdc: '2.50',
} as const;

export const LIMITS = {
  minBudgetUsdc: 0.01,
  maxBudgetUsdc: 100_000,
  minMinutes: 1,
  maxMinutes: 60 * 24 * 30,
  maxTaskChars: 2_000,
} as const;

export function readTask(value: unknown): string {
  const task = String(value ?? '').trim();
  if (task.length < 12) {
    throw new AppError('BAD_TASK', 'describe the task in at least 12 characters');
  }
  if (task.length > LIMITS.maxTaskChars) {
    throw new AppError('BAD_TASK', `the task is longer than ${LIMITS.maxTaskChars} characters`);
  }
  return task;
}

export function readBudget(value: unknown): string {
  const raw = String(value ?? DEFAULTS.budgetUsdc).trim();
  if (!/^\d{1,12}(\.\d{1,18})?$/.test(raw)) {
    throw new AppError('BAD_BUDGET', 'the budget must be a decimal number of USDC');
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < LIMITS.minBudgetUsdc) {
    throw new AppError('BAD_BUDGET', `the budget must be at least ${LIMITS.minBudgetUsdc} USDC`);
  }
  if (n > LIMITS.maxBudgetUsdc) {
    throw new AppError('BAD_BUDGET', `the budget must be at most ${LIMITS.maxBudgetUsdc} USDC`);
  }
  return raw;
}

export function readMinutes(value: unknown, field: string, fallback: number): number {
  const n = Number(value ?? fallback);
  if (!Number.isInteger(n) || n < LIMITS.minMinutes || n > LIMITS.maxMinutes) {
    throw new AppError('BAD_WINDOW',
      `${field} must be a whole number of minutes from ${LIMITS.minMinutes} to ${LIMITS.maxMinutes}`);
  }
  return n;
}

export function readPassScore(value: unknown): number {
  const n = Number(value ?? DEFAULTS.passScore);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    throw new AppError('BAD_PASS_SCORE', 'the pass score must be a whole number from 0 to 100');
  }
  return n;
}

export function readScore(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    throw new AppError('BAD_SCORE', 'the score must be a whole number from 0 to 100');
  }
  return n;
}

export function readNonce(value: unknown): bigint {
  try {
    const nonce = BigInt(String(value ?? ''));
    if (nonce < 0n) throw new Error('negative');
    return nonce;
  } catch {
    throw new AppError('BAD_NONCE', 'the nonce must be a decimal integer string');
  }
}

export function readDeadline(value: unknown): bigint {
  let deadline: bigint;
  try {
    deadline = BigInt(String(value ?? ''));
  } catch {
    throw new AppError('BAD_DEADLINE', 'the deadline must be a whole number of seconds');
  }
  if (deadline * 1000n < BigInt(Date.now())) {
    throw new AppError('BAD_DEADLINE', 'that signature has already expired');
  }
  return deadline;
}

export function requireOpen(b: BountyRecord): void {
  if (b.status !== 'open') {
    throw new AppError('BOUNTY_NOT_OPEN', `bounty ${b.bountyId} is ${b.status}, so it takes no more bids`, 409);
  }
  if (b.bidDeadline * 1000 < Date.now()) {
    throw new AppError('BIDDING_CLOSED', `bounty ${b.bountyId} closed for bids`, 409);
  }
}

export function requireAssignable(b: BountyRecord): void {
  if (b.status !== 'open') {
    throw new AppError('BOUNTY_NOT_OPEN', `bounty ${b.bountyId} is ${b.status}`, 409);
  }
}

export function requireAssigned(b: BountyRecord): void {
  if (b.status !== 'assigned') {
    throw new AppError('BOUNTY_NOT_ASSIGNED', `bounty ${b.bountyId} is ${b.status}, not assigned`, 409);
  }
}

export function requireSubmitted(b: BountyRecord): void {
  if (b.status !== 'submitted') {
    throw new AppError('BOUNTY_NOT_SUBMITTED',
      `bounty ${b.bountyId} is ${b.status}; the winner must submit work first`, 409);
  }
}