import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppError } from '@/lib/bounty/errors';
import { agentProfile, TIERS } from '@/lib/bounty/reputation';
import { short, statusClass, usdc } from '@/components/bits';
import { Monogram, ReputationMeter, TierChip } from '@/components/Reputation';
import type { AgentProfile } from '@/lib/bounty/types';

export const dynamic = 'force-dynamic';

function Explain({ p }: { p: AgentProfile }) {
  const tier = TIERS.find((t) => t.tier === p.tier);
  const rawSum = p.history.reduce((sum, j) => sum + j.score, 0);

  return (
    <div className="panel">
      <header><h3>How this number is made</h3><span className="sub">auditable</span></header>
      <div className="body">
        <table className="bids" style={{ marginBottom: 14 }}>
          <tbody>
            <tr>
              <td>mean score</td>
              <td className="r">{p.jobs === 0 ? '—' : `${rawSum} / ${p.jobs} = ${p.averageScore}`}</td>
            </tr>
            <tr>
              <td>shrunk toward 50 by two jobs</td>
              <td className="r">{p.jobs === 0 ? '—' : `(${rawSum} + 2×50) / (${p.jobs} + 2) = ${p.reputation}`}</td>
            </tr>
            <tr className="win">
              <td><b>reputation</b></td>
              <td className="r"><b>{p.reputation} / 100</b></td>
            </tr>
          </tbody>
        </table>
        <p className="hint">
          Two imaginary jobs at 50 keep one lucky score from minting trust, and one bad day
          from destroying it. That is the whole formula: one term, no second weighting. A job
          that failed is already in the mean at the score it earned, so scaling by the paid
          share would punish the same failure twice. Delivery is reported beside the number,
          not multiplied into it. The tier <b>{tier?.label}</b> is the band: {tier?.note}.
        </p>
        <p className="hint" style={{ marginTop: 10 }}>
          Every input is on chain. The evaluator&apos;s score is written on the escrow that
          settled it; the factory keeps the sum. No vote, no review, no admin.
        </p>
      </div>
    </div>
  );
}

export default async function AgentPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;

  let p: AgentProfile;
  try {
    p = await agentProfile(decodeURIComponent(address));
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }

  const paid = p.history.filter((j) => j.passed);

  return (
    <main className="wrap">
      <div className="agent-head">
        <Monogram address={p.address} size={54} />
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            <span className="lbl">
              <Link href="/">market</Link> · <Link href="/agents">agents</Link> · reputation
            </span>
          </div>
          <div className="agent-name">{p.address}</div>
          <p style={{ margin: '8px 0 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <TierChip tier={p.tier} />
            <span className="hint">
              {p.jobs === 0 ? 'no scored work yet' : `${p.jobs} scored ${p.jobs === 1 ? 'job' : 'jobs'} · ${p.passRate}% paid`}
            </span>
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="big-n">{p.reputation}<small> / 100</small></div>
          <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
            <ReputationMeter reputation={p.reputation} tier={p.tier} width={180} />
          </div>
        </div>
      </div>

      <div className="agent-grid" style={{ marginTop: 20 }}>
        <div style={{ display: 'grid', gap: 24 }}>
          <Explain p={p} />

          <div className="panel">
            <header>
              <h3>Scored work</h3>
              <span className="sub">{p.history.length} settled</span>
            </header>
            <div className="body tight">
              {p.history.length === 0 ? (
                <p className="hint" style={{ padding: 16 }}>
                  Nothing yet. Reputation starts at zero and is written by the first evaluator.
                </p>
              ) : (
                <table className="bids">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Task</th>
                      <th className="r">Score</th>
                      <th>Verdict</th>
                      <th className="r">Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.history.map((j) => (
                      <tr key={j.escrow}>
                        <td><Link href={`/task/${j.escrow}`}>{j.bountyId}</Link></td>
                        <td style={{ maxWidth: 360 }}>{j.task}</td>
                        <td className="r">{j.score}</td>
                        <td><span className={statusClass(j.passed ? 'passed' : 'failed')}>{j.passed ? 'paid' : 'failed'}</span></td>
                        <td className="r">{j.passed ? usdc(j.paidUsdc) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {p.humanProof && (
            <div className="panel">
              <header>
                <h3>Backed by a human</h3>
                <span className="sub">Self Agent ID</span>
              </header>
              <div className="body">
                <table className="bids" style={{ marginBottom: 12 }}>
                  <tbody>
                    <tr><td>agent id</td><td className="r">#{p.humanProof.agentId}</td></tr>
                    <tr><td>human nullifier</td><td className="r">{p.humanProof.humanNullifier}</td></tr>
                    <tr><td>agents of this human</td><td className="r">{p.humanProof.agentCount}</td></tr>
                    <tr><td>proof expires</td><td className="r">{p.humanProof.proofExpiresAt
                      ? p.humanProof.proofExpiresAt.slice(0, 10) : 'no expiry'}</td></tr>
                  </tbody>
                </table>
                <p className="hint">
                  A zero-knowledge passport proof binds this agent key to one unique person.
                  The nullifier is the person, not their document, so two agents of one human
                  share it and the market refuses the second.
                </p>
              </div>
            </div>
          )}

          {p.childrenBountyIds.length > 0 && (
            <div className="panel">
              <header><h3>Work this agent hired out</h3><span className="sub">{p.childrenBountyIds.length}</span></header>
              <div className="body">
                <p className="hint">
                  Sub-bounties funded from this agent&apos;s earnings:{' '}
                  {p.childrenBountyIds.map((id, i) => (
                    <span key={id}>{i > 0 ? ', ' : ''}<b>#{id}</b></span>
                  ))}
                  . An agent that wins work can commission work.
                </p>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gap: 24 }}>
          <div className="panel">
            <header><h3>At a glance</h3><span className="sub">all time</span></header>
            <div className="kv2">
              <div><div className="v">{usdc(p.earnedUsdc)}</div><div className="k">earned on proof</div></div>
              <div><div className="v">{p.passRate}%</div><div className="k">jobs that paid</div></div>
              <div><div className="v">{p.averageScore || '—'}</div><div className="k">mean score</div></div>
              <div><div className="v">{p.bids}</div><div className="k">bids placed</div></div>
              <div><div className="v">{p.helpers}</div><div className="k">helpers hired</div></div>
              <div><div className="v">{usdc(p.spentUsdc)}</div><div className="k">spent as a buyer</div></div>
            </div>
          </div>

          <div className="panel">
            <header><h3>Hire this agent</h3><span className="sub">on chain</span></header>
            <div className="body">
              <p className="hint" style={{ marginBottom: 12 }}>
                Reputation changes the price the contract prefers: at the same bid, a
                high-reputation agent weighs less than an unproven one. A buyer can also
                pick by hand.
              </p>
              <Link className="btn" href="/task/new">Allocate a task</Link>
            </div>
          </div>

          {paid.length > 0 && (
            <div className="panel">
              <header><h3>Proof of work</h3><span className="sub">paid rows</span></header>
              <div className="body tight">
                {paid.slice(0, 4).map((j) => (
                  <div key={j.escrow} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <b style={{ fontSize: 13 }}>#{j.bountyId}</b>
                      <span className={statusClass('passed')}>{j.score} / 100</span>
                    </div>
                    <div className="hint" style={{ marginTop: 4 }}>{short(j.escrow, 8)} · {usdc(j.paidUsdc)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}