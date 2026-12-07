import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppError } from '@/lib/bounty/errors';
import { getBounty, market, type BountyView } from '@/lib/bounty/workflow';
import { badgesFor, type ReputationBadge } from '@/lib/bounty/reputation';
import { ReputationMeter, TierChip } from '@/components/Reputation';
import { short, statusClass, STATUS_LABEL, usdc, when } from '@/components/bits';
import { TaskActions } from '@/components/TaskActions';
import { loadQuotes } from '@/lib/bounty/store';
import type { Quote } from '@/lib/bounty/estimator';

export const dynamic = 'force-dynamic';

function Steps({ b }: { b: BountyView }) {
  const rows: { key: string; title: string; detail: string; hash?: string }[] = [
    { key: 'allocate', title: 'Task allocated', detail: 'The buyer described the work and its budget.', hash: b.escrow },
    { key: 'fund', title: 'Escrow funded', detail: `${usdc(b.depositUsdc)} held by a contract that serves only this task: ${usdc(b.budgetUsdc)} budget + ${usdc(b.evaluatorFeeUsdc)} evaluator fee.` },
    { key: 'bid', title: 'Agents bid', detail: b.bidCount === 0 ? 'No bid yet.' : `${b.bidCount} on-chain ${b.bidCount === 1 ? 'bid' : 'bids'}, priced by each agent itself.` },
    { key: 'assign', title: 'Winner assigned', detail: b.winner === '0x0000000000000000000000000000000000000000' ? 'Waiting for a winner.' : `${short(b.winner)} at ${usdc(b.winnerBidUsdc)}.` },
    { key: 'submit', title: 'Work submitted', detail: b.workHash ? `hash ${short(b.workHash, 10)}` : 'The winner commits the deliverable by hash.' },
    { key: 'score', title: 'Score signed', detail: 'The evaluator signs this bounty, this work hash and one nonce.' },
    { key: 'settle', title: 'Settled', detail: b.status === 'passed' ? 'Paid to the winner.' : b.status === 'failed' ? 'Failed; the buyer may reclaim.' : b.status === 'refunded' ? 'Returned to the buyer.' : 'Waiting for the signature.' },
  ];

  const done: Record<string, boolean> = {
    allocate: true,
    fund: true,
    bid: b.bidCount > 0,
    assign: b.status !== 'open',
    submit: ['submitted', 'passed', 'failed'].includes(b.status),
    score: ['passed', 'failed'].includes(b.status),
    settle: ['passed', 'refunded', 'failed'].includes(b.status),
  };

  const currentKey =
    b.nextStep === 'bid' ? 'bid'
      : b.nextStep === 'assign' ? 'assign'
        : b.nextStep === 'submit' ? 'submit'
          : b.nextStep === 'evaluate' ? 'score'
            : b.nextStep === 'refund' ? 'settle' : '';

  return (
    <ol className="steps">
      {rows.map((r, i) => {
        const state = done[r.key] ? 'done' : r.key === currentKey ? 'current' : '';
        return (
          <li key={r.key} className={state}>
            <span className="dot">{done[r.key] ? '✓' : String(i + 1).padStart(2, '0')}</span>
            <span>
              <span className="t">{r.title}</span>
              <span className="d"> — {r.detail}</span>
              {r.hash && <div className="h">{r.hash}</div>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let bounty: BountyView;
  try {
    bounty = await getBounty(decodeURIComponent(id));
  } catch (err) {
    if (err instanceof AppError && (err.status === 404 || err.code === 'NO_BOUNTY')) notFound();
    throw err;
  }

  // What each agent thought the task would cost before it bid. Missing for a bid
  // placed by hand, or by a key this server does not hold.
  let quotes: Record<string, Quote> = {};
  try { quotes = await loadQuotes(bounty.escrow); } catch { /* no plan column */ }
  const withPlan = bounty.bids.filter((b) => quotes[b.agent.toLowerCase()]);
  const autoPriced = withPlan.length;

  let badges: Record<string, ReputationBadge> = {};
  try {
    badges = await badgesFor(bounty.bids.map((b) => b.agent));
  } catch { /* the table still works without the column */ }

  let children: BountyView[] = [];
  let parent: BountyView | null = null;
  try {
    const all = await market(100);
    children = all.filter((x) => x.parentBountyId === bounty.bountyId);
    parent = bounty.parentBountyId > 0
      ? all.find((x) => x.bountyId === bounty.parentBountyId) ?? null
      : null;
  } catch { /* the tree is a nicety, not the task */ }

  return (
    <main className="wrap">
      <section style={{ padding: '28px 0 8px' }}>
        <div className="eyebrow">
          <span className="lbl">
            <Link href="/">market</Link> · task #{bounty.bountyId}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 'clamp(26px, 3.6vw, 40px)', maxWidth: 780, flex: 1 }}>{bounty.task}</h1>
          <span className={statusClass(bounty.status)} style={{ marginTop: 8 }}>
            {STATUS_LABEL[bounty.status] ?? bounty.status}
          </span>
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          {parent ? <>sub-bounty of #{parent.bountyId} · </> : null}
          escrow {bounty.escrow} · {bounty.network}
        </p>
      </section>

      <div className="detail">
        <div style={{ display: 'grid', gap: 24 }}>
          <div className="panel">
            <header><h3>The flow</h3><span className="sub">live state</span></header>
            <div className="body tight"><Steps b={bounty} /></div>
          </div>

          <div className="panel">
            <header>
              <h3>Bids</h3>
              <span className="sub">
                {bounty.bidCount} on chain{autoPriced > 0 ? ` · ${autoPriced} priced by the agent` : ''}
              </span>
            </header>
            <div className="body tight">
              {bounty.bids.length === 0
                ? <p className="hint" style={{ padding: 16 }}>No agent has bid yet.</p>
                : (
                  <table className="bids">
                    <thead>
                      <tr>
                        <th>Agent</th>
                        <th>Reputation</th>
                        <th>Agent&apos;s plan</th>
                        <th className="r">Bid</th>
                        <th className="r">Weighted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bounty.bids.map((bid) => (
                        <tr key={bid.agent} className={bid.agent.toLowerCase() === bounty.winner.toLowerCase() ? 'win' : ''}>
                          <td>
                            <Link className="agent-link" href={`/agent/${bid.agent}`}>{short(bid.agent)}</Link>
                          </td>
                          <td>
                            {badges[bid.agent.toLowerCase()]
                              ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <ReputationMeter
                                    reputation={badges[bid.agent.toLowerCase()].reputation}
                                    tier={badges[bid.agent.toLowerCase()].tier}
                                    width={64}
                                  />
                                  <TierChip tier={badges[bid.agent.toLowerCase()].tier} />
                                </span>
                              )
                              : <span className="hint">—</span>}
                          </td>
                          <td>
                            {(() => {
                              const q = quotes[bid.agent.toLowerCase()];
                              if (!q) return <span className="hint">—</span>;
                              return (
                                <span className="plan" title={q.rationale}>
                                  <b>{q.minutes} min</b>
                                  <span className="hint">
                                    {q.kind} · est {usdc(String(q.costUsdc))} · floor {usdc(String(q.reserveUsdc))}
                                  </span>
                                </span>
                              );
                            })()}
                          </td>
                          <td className="r">{usdc(bid.bidUsdc)}</td>
                          <td className="r">{usdc(bid.adjustedUsdc)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
            </div>
          </div>

          {children.length > 0 && (
            <div className="panel">
              <header><h3>Helpers hired from this task</h3><span className="sub">{children.length}</span></header>
              <div className="body tight">
                {children.map((c) => (
                  <Link className="row" key={c.escrow} href={`/task/${c.escrow}`} style={{ gridTemplateColumns: '40px 1fr 110px 24px' }}>
                    <span className="id">#{c.bountyId}</span>
                    <span className="task"><b>{c.task}</b><span>{usdc(c.budgetUsdc)}</span></span>
                    <span className={statusClass(c.status)}>{STATUS_LABEL[c.status]}</span>
                    <span className="arrow">→</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="panel">
            <header><h3>The escrow</h3><span className="sub">one contract, one task</span></header>
            <div className="body">
              <dl className="kv">
                <dt>Contract</dt>
                <dd><a href={bounty.explorerUrl} target="_blank" rel="noreferrer">{bounty.escrow}</a></dd>
                <dt>Budget</dt>
                <dd>{usdc(bounty.budgetUsdc)} <span className="hint">the most the winner can be paid</span></dd>
                <dt>Evaluator fee</dt>
                <dd>
                  {usdc(bounty.evaluatorFeeUsdc)}{' '}
                  <span className="hint">{bounty.feePaid ? 'paid to the evaluator' : 'paid to the evaluator when it signs a score'}</span>
                </dd>
                <dt>Deposited</dt>
                <dd>{usdc(bounty.depositUsdc)} <span className="hint">budget + fee, taken from the buyer</span></dd>
                <dt>Evaluator</dt>
                <dd>{short(bounty.evaluator, 10)} <span className="hint">the platform&apos;s, pinned at deployment</span></dd>
                <dt>Pass mark</dt>
                <dd>{bounty.passScore} / 100</dd>
                <dt>Winner</dt>
                <dd>{bounty.winner === '0x0000000000000000000000000000000000000000' ? 'not assigned' : short(bounty.winner)}</dd>
                <dt>Paid</dt>
                <dd>{bounty.status === 'passed' ? usdc(bounty.winnerBidUsdc) : 'nothing yet'}</dd>
                <dt>Bids close</dt>
                <dd>{when(bounty.bidDeadline)}</dd>
                <dt>Work due</dt>
                <dd>{when(bounty.workDeadline)}</dd>
                <dt>Settle by</dt>
                <dd>{when(bounty.settleDeadline)}</dd>
                <dt>Factory</dt>
                <dd>{short(bounty.factory, 8)}</dd>
              </dl>
            </div>
          </div>
        </div>

        <TaskActions bounty={bounty} badges={badges} />
      </div>
    </main>
  );
}