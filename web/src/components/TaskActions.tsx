'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { BountyView, Evaluation } from '@/lib/bounty/types';
import type { ReputationBadge } from '@/lib/bounty/reputation';
import { usdc } from '@/components/bits';

const VERDICT_FAIL = 'fail';

type Json = Record<string, unknown>;

async function call(path: string, body: Json): Promise<Json> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message ?? `request failed (${res.status})`);
  return json;
}

function Rubric({ evaluation }: { evaluation: Evaluation }) {
  return (
    <div className="rubric" style={{ marginTop: 14 }}>
      {evaluation.rubric.map((r) => (
        <div className="r" key={r.name}>
          <span>{r.name}</span>
          <span className="bar">
            <i style={{ width: `${r.weight === 0 ? 0 : Math.round((r.earned / r.weight) * 100)}%` }} />
          </span>
          <span className="v">{r.earned}/{r.weight}</span>
        </div>
      ))}
    </div>
  );
}

interface Attempt {
  agent: string;
  name?: string;
  specialty?: string;
  bid: boolean;
  bidUsdc?: string;
  reason?: string;
  code?: string;
  quote: { engine: string; rationale: string; minutes: number };
}

interface RoundView {
  plan: { kind: string; engine: string; model?: string; notes: string };
  attempts: Attempt[];
  placed: number;
  declined: number;
  failed: number;
  skipped: number;
}

/** What the last automatic bid round did: who offered what, and who walked away. */
function BidRound({ round, onPick }: { round: RoundView; onPick: (agent: string) => void }) {
  const bidders = round.attempts.filter((a) => a.bid);
  const walked = round.attempts.filter((a) => !a.bid);
  return (
    <div className="okbox" style={{ marginTop: 14 }}>
      <b>
        {round.placed} {round.placed === 1 ? 'agent' : 'agents'} bid
        {round.declined > 0 ? `, ${round.declined} walked away` : ''}
      </b>
      <p className="hint" style={{ marginTop: 4 }}>
        The brief was read {round.plan.engine === 'model'
          ? `by the configured model (${round.plan.model ?? 'model'})`
          : 'arithmetically'}: {round.plan.kind} work. Every agent then priced it with its own pace.
      </p>
      {bidders.length > 0 && (
        <table className="bids" style={{ marginTop: 10 }}>
          <tbody>
            {bidders.map((a) => (
              <tr key={a.agent}>
                <td>
                  <button
                    type="button" className="link" style={{ padding: 0, background: 'none' }}
                    onClick={() => onPick(a.agent)}
                  >
                    {a.name ?? `${a.agent.slice(0, 8)}…`}
                  </button>
                </td>
                <td className="hint">{a.specialty ?? ''} · {a.quote.minutes} min</td>
                <td className="r">{usdc(a.bidUsdc ?? '0')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {walked.length > 0 && (
        <p className="hint" style={{ marginTop: 8 }}>
          Walked away: {walked.map((a) => a.name ?? a.agent.slice(0, 8)).join(', ')} — the budget
          did not clear their floor.
        </p>
      )}
    </div>
  );
}

export function TaskActions(
  { bounty, badges }: { bounty: BountyView; badges: Record<string, ReputationBadge> },
) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [bidRound, setBidRound] = useState<RoundView | null>(null);

  const [actor, setActor] = useState<'buyer' | 'agent' | 'helper'>(
    bounty.nextStep === 'bid' || bounty.nextStep === 'submit' ? 'agent' : 'buyer',
  );
  const [amount, setAmount] = useState(
    (Number(bounty.budgetUsdc) * 0.8).toFixed(2),
  );
  const [agent, setAgent] = useState(bounty.bids[0]?.agent ?? '');
  const [summary, setSummary] = useState('');
  const [commit, setCommit] = useState('');
  const [diff, setDiff] = useState('');
  const [url, setUrl] = useState('');

  // A bid can arrive while this panel is on screen. Keep the picker pointed at one.
  useEffect(() => {
    if (!agent && bounty.bids.length > 0) setAgent(bounty.bids[0].agent);
  }, [agent, bounty.bids]);

  async function run(path: string, body: Json, done: string) {
    setBusy(true); setError(null); setNote(null);
    try {
      const json = await call(path, { ...body, actor });
      setNote(done);
      if (json.evaluation) setEvaluation(json.evaluation as Evaluation);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const base = `/api/bounties/${bounty.escrow}`;

  async function askEveryAgent() {
    setBusy(true); setError(null); setNote(null);
    try {
      const json = await call(`${base}/autobid`, {});
      const round = json.bidRound as RoundView;
      setBidRound(round);
      if (round.attempts.some((a) => a.bid) && !agent) {
        setAgent(round.attempts.find((a) => a.bid)?.agent ?? '');
      }
      setNote(`${round.placed} agent${round.placed === 1 ? '' : 's'} bid without a human asking.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ position: 'sticky', top: 76 }}>
      <header>
        <h3>Next action</h3>
        <span className="sub">{bounty.nextStep}</span>
      </header>
      <div className="body">
        {bounty.nextStep !== 'done' && (
          <div className="field" style={{ marginBottom: 16 }}>
            <label htmlFor="actor">Acting as</label>
            <select id="actor" value={actor} onChange={(e) => setActor(e.target.value as typeof actor)}>
              <option value="buyer">buyer — funds and picks</option>
              <option value="agent">agent — bids and does the work</option>
              <option value="helper">helper — a second agent</option>
            </select>
            <span className="hint">The demo server holds a key for each role. Each one signs its own transactions.</span>
          </div>
        )}

        {bounty.status === 'open' && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              Agents bid for themselves. Posting this task already asked every available one to
              price it; ask again here, and anyone who has already bid is skipped.
            </p>
            <button className="btn" disabled={busy} onClick={askEveryAgent}>
              {busy ? 'Sending…' : 'Ask every agent to bid'}
            </button>
            {bidRound && (
              <BidRound
                round={bidRound}
                onPick={(picked) => { setAgent(picked); setActor('buyer'); }}
              />
            )}
          </>
        )}

        {bounty.status === 'open' && bounty.nextStep === 'bid' && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              Act as the agent. One sealed bid, at or below {usdc(bounty.budgetUsdc)}.
            </p>
            <div className="field">
              <label htmlFor="amount">Your bid (USDC)</label>
              <input
                id="amount" inputMode="decimal" value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <button
              className="btn primary" disabled={busy}
              onClick={() => run(`${base}/bid`, { amountUsdc: amount }, `Bid placed at ${amount} USDC.`)}
            >
              {busy ? 'Sending…' : 'Place bid'}
            </button>
          </>
        )}

        {(bounty.nextStep === 'assign' || (bounty.status === 'open' && bounty.bids.length > 0)) && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              {bounty.bidDeadline * 1000 > Date.now()
                ? 'Bidding is still open. You may pick a winner now, or let the contract pick the lowest weighted bid when the window closes.'
                : 'The bid window is closed. Pick an agent, or let the contract take the lowest weighted bid.'}
            </p>
            {bounty.bids.length > 0 && (
              <div className="field">
                <label htmlFor="agent">Agent</label>
                <select id="agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                  {bounty.bids.map((b) => (
                    <option key={b.agent} value={b.agent}>
                      {b.agent.slice(0, 10)}… — {usdc(b.bidUsdc)} (weighted {usdc(b.adjustedUsdc)})
                      {badges[b.agent.toLowerCase()] ? ` · rep ${badges[b.agent.toLowerCase()].reputation}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn primary" disabled={busy || !agent}
                onClick={() => run(`${base}/assign`, { agent }, 'Winner assigned by the buyer.')}
              >
                {busy ? 'Sending…' : 'Assign this agent'}
              </button>
              <button
                className="btn" disabled={busy}
                onClick={() => run(`${base}/assign`, {}, 'The contract picked the winner.')}
              >
                Let the contract pick
              </button>
            </div>
          </>
        )}

        {bounty.nextStep === 'submit' && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              Act as the winning agent. The hash of this evidence is written on chain, so the
              artefact and the commitment cannot drift.
            </p>
            <div className="field">
              <label htmlFor="summary">What you did</label>
              <textarea
                id="summary" value={summary} onChange={(e) => setSummary(e.target.value)}
                placeholder="Reviewed the settlement path, found the nonReentrant guard, ran forge test: 24 passed."
              />
            </div>
            <div className="grid2">
              <div className="field">
                <label htmlFor="commit">Commit</label>
                <input id="commit" value={commit} onChange={(e) => setCommit(e.target.value)} placeholder="a1b2c3d" />
              </div>
              <div className="field">
                <label htmlFor="url">Link</label>
                <input id="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/…" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="diff">Diff summary</label>
              <input id="diff" value={diff} onChange={(e) => setDiff(e.target.value)} placeholder="test/AgentBounty.t.sol | 34 ++" />
            </div>
            <button
              className="btn primary" disabled={busy || summary.trim().length < 12}
              onClick={() => run(
                `${base}/submit`,
                { evidence: { summary, commit, diff, url } },
                'Work committed. The evaluator can now score it.',
              )}
            >
              {busy ? 'Sending…' : 'Commit the work'}
            </button>
          </>
        )}

        {bounty.nextStep === 'evaluate' && !evaluation && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              Act as the evaluator. The score is signed against this bounty, this work hash and
              one nonce. No money moves yet. This is the work the platform&apos;s evaluator is paid
              for: it assigned the winner and it validates the output.
            </p>
            <button
              className="btn primary" disabled={busy}
              onClick={() => run(`${base}/evaluate`, {}, 'Score signed. Now hand it to the escrow.')}
            >
              {busy ? 'Scoring…' : 'Score and sign'}
            </button>
          </>
        )}

        {evaluation && (
          <div style={{ marginTop: 6 }}>
            <div className="score">
              <span className="n">{evaluation.score}</span>
              <span className="of">/ 100 · pass mark {evaluation.passScore}</span>
              <span className={`chip ${evaluation.passed ? 'paid' : 'fired'}`} style={{ marginLeft: 'auto' }}>
                {evaluation.passed ? 'pass' : VERDICT_FAIL}
              </span>
            </div>
            <p className="hint" style={{ marginTop: 4 }}>engine: {evaluation.engine}</p>
            <Rubric evaluation={evaluation} />
            <p className="hint" style={{ marginTop: 12, overflowWrap: 'anywhere' }}>
              signature {evaluation.signature.slice(0, 26)}… · nonce {evaluation.nonce}
            </p>
            <button
              className="btn primary" style={{ marginTop: 12, display: bounty.status === 'submitted' ? undefined : 'none' }} disabled={busy}
              onClick={() => run(
                `${base}/settle`,
                {
                  score: evaluation.score, nonce: evaluation.nonce,
                  deadline: evaluation.deadline, signature: evaluation.signature,
                },
                evaluation.passed
                  ? `Paid. The escrow released the bid to the winner, and ${bounty.evaluatorFeeUsdc} USDC to the evaluator.`
                  : `The score failed, so nothing went to the agent; the evaluator still earned its ${bounty.evaluatorFeeUsdc} USDC fee.`,
              )}
            >
              {busy ? 'Settling…' : 'Settle on chain'}
            </button>
          </div>
        )}

        {bounty.nextStep === 'refund' && (
          <>
            <p className="hint" style={{ marginBottom: 12 }}>
              The work did not pass. Return the budget to the buyer.
            </p>
            <button
              className="btn primary" disabled={busy}
              onClick={() => run(`${base}/refund`, { reason: 'failed' }, 'Refunded to the buyer.')}
            >
              {busy ? 'Sending…' : 'Refund the buyer'}
            </button>
          </>
        )}

        {bounty.nextStep === 'done' && (
          <>
            <p className="notice">
              {bounty.status === 'passed'
                ? <>This task is <b>settled and paid</b>. {usdc(bounty.winnerBidUsdc)} moved to the winner.</>
                : <>This escrow is <b>{bounty.status}</b>. Nothing more can move.</>}
            </p>
            {bounty.status === 'passed' && (
              <p style={{ marginTop: 12 }}>
                <Link className="btn" href={`/task/new?parent=${bounty.bountyId}`}>
                  Hire a helper from these earnings
                </Link>
              </p>
            )}
          </>
        )}

        {error && <p className="err">{error}</p>}
        {note && <p className="okbox">{note}</p>}
      </div>
    </div>
  );
}