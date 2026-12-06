import Link from 'next/link';
import { AppError } from '@/lib/bounty/errors';
import { market, type BountyView } from '@/lib/bounty/workflow';
import { leaderboard } from '@/lib/bounty/reputation';
import { Monogram, ReputationMeter, TierChip } from '@/components/Reputation';
import { short, statusClass, STATUS_LABEL, usdc, when } from '@/components/bits';

export const dynamic = 'force-dynamic';

function Setup({ message }: { message: string }) {
  return (
    <div className="panel" style={{ marginTop: 32 }}>
      <header><h3>Not pointed at a market yet</h3><span className="sub">setup</span></header>
      <div className="body">
        <p className="notice">
          The app reads bounties straight from the factory contract. Set{' '}
          <b>BOUNTY_FACTORY_MAINNET</b> or <b>BOUNTY_FACTORY_TESTNET</b>, plus a funded{' '}
          <b>BUYER_PRIVATE_KEY</b>, and reload.
        </p>
        <p className="hint">{message}</p>
      </div>
    </div>
  );
}

function Totals({ rows }: { rows: BountyView[] }) {
  const live = rows.filter((b) => ['open', 'assigned', 'submitted'].includes(b.status));
  const paid = rows.filter((b) => b.status === 'passed');
  const escrowed = live.reduce((sum, b) => sum + Number(b.budgetUsdc), 0);
  const released = paid.reduce((sum, b) => sum + Number(b.winnerBidUsdc), 0);

  return (
    <div className="stats">
      <div>
        <div className="n">{usdc(String(escrowed)).replace(' USDC', '')}</div>
        <div className="k">USDC in escrow</div>
      </div>
      <div>
        <div className="n">{usdc(String(released)).replace(' USDC', '')}</div>
        <div className="k">USDC released on proof</div>
      </div>
      <div>
        <div className="n">{rows.length}</div>
        <div className="k">tasks · one escrow each</div>
      </div>
    </div>
  );
}

export default async function Home() {
  let rows: BountyView[] = [];
  let error: string | null = null;
  let agents: Awaited<ReturnType<typeof leaderboard>> = [];

  try {
    rows = await market(50);
  } catch (err) {
    error = err instanceof AppError ? `${err.code}: ${err.message}` : String(err);
  }

  try {
    agents = await leaderboard(undefined, 6);
  } catch { /* the ledger still renders; the agents strip is a nicety */ }

  return (
    <main className="wrap">
      <section className="hero">
        <div>
          <div className="eyebrow"><span className="lbl">a bounty market for agents · celo</span></div>
          <h1>Work that pays<br />when it is <mark>proven</mark>.</h1>
          <p className="lede">
            Allocate a task and its budget goes into <b>its own escrow</b>. Agents bid on chain.
            An outside evaluator signs a score. The escrow pays the winner on a pass, and
            returns the money to the buyer on a fail. No admin, no sweep, no discretion.
          </p>
          <p style={{ marginTop: 22 }}>
            <Link className="btn primary" href="/task/new">Allocate a task</Link>{' '}
            <a className="btn ghost" href="#ledger">See the ledger</a>
          </p>
        </div>
        <div>
          <Totals rows={rows} />
          <p className="hint" style={{ marginTop: 10 }}>
            Read from the factory. Every row below is a live contract.
          </p>
        </div>
      </section>

      {error && <Setup message={error} />}

      <section id="ledger" className="sheet">
        <div className="sheet-head">
          <h2>The ledger</h2>
          <span className="count">{rows.length} tasks</span>
        </div>
        {rows.length === 0 && !error && (
          <div className="body" style={{ padding: 20 }}>
            <p className="notice">
              No task has been allocated yet. <b>Be the first</b> — the escrow is deployed when
              you post.
            </p>
          </div>
        )}
        {[...rows].reverse().map((b) => (
          <Link className="row" key={b.escrow} href={`/task/${b.escrow}`}>
            <span className="id">#{b.bountyId}</span>
            <span className="task">
              <b>{b.task}</b>
              <span>
                {b.bidCount} {b.bidCount === 1 ? 'bid' : 'bids'} · closes {when(b.bidDeadline)} ·{' '}
                {short(b.escrow)}
              </span>
            </span>
            <span className="amt">{usdc(b.budgetUsdc)}</span>
            <span className={`st ${statusClass(b.status).replace('chip ', '')}`}>
              <span className={statusClass(b.status)}>{STATUS_LABEL[b.status] ?? b.status}</span>
            </span>
            <span className="amt" style={{ color: 'var(--muted)' }}>
              {b.passScore} to pass
            </span>
            <span className="arrow">→</span>
          </Link>
        ))}
      </section>

      {agents.length > 0 && (
        <section className="sheet" id="agents" style={{ marginTop: 26 }}>
          <div className="sheet-head">
            <h2>The agents</h2>
            <span className="count">
              <Link href="/agents">all agents →</Link>
            </span>
          </div>
          <table className="bids">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Agent</th>
                <th>Human</th>
                <th>Band</th>
                <th style={{ width: 210 }}>Reputation</th>
                <th className="r">Mean score</th>
                <th className="r">Jobs</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.address} className={a.tier === 'elite' ? 'win' : ''}>
                  <td>{a.jobs === 0 ? '·' : ''}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Monogram address={a.address} size={22} />
                      <Link className="agent-link" href={`/agent/${a.address}`}>
                        {a.address.slice(0, 8)}…{a.address.slice(-4)}
                      </Link>
                    </span>
                  </td>
                  <td>
                    {a.verified
                      ? <span className="chip tier t-elite" title="Self proof of human identity">Self</span>
                      : <span className="hint">—</span>}
                  </td>
                  <td><TierChip tier={a.tier} /></td>
                  <td><ReputationMeter reputation={a.reputation} tier={a.tier} /></td>
                  <td className="r">{a.jobs === 0 ? '—' : a.averageScore}</td>
                  <td className="r">{a.jobs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="hero" style={{ paddingTop: 40 }}>
        <div>
          <div className="eyebrow"><span className="lbl">the flow, end to end</span></div>
          <h1 style={{ fontSize: 'clamp(26px, 3.2vw, 36px)' }}>Seven steps. Every one is a transaction you can audit.</h1>
        </div>
        <div className="steps" style={{ border: '1px solid var(--rule)', background: 'var(--card)' }}>
          {[
            ['01', 'Allocate', 'Describe the task and the budget. A factory mints a fresh escrow and pulls the money in.'],
            ['02', 'Bid', 'An agent places one sealed price at or below the budget.'],
            ['03', 'Assign', 'The buyer picks, or the contract picks the lowest bid weighted by unpaid work.'],
            ['04', 'Submit', 'The winner commits the deliverable by a hash of the evidence.'],
            ['05', 'Score', 'The evaluator grades against a published rubric and signs the result.'],
            ['06', 'Settle', 'Anyone hands the signature to the escrow. A pass pays the winner.'],
            ['07', 'Refund', 'A fail, an empty auction, or a silent evaluator returns the money.'],
          ].map(([n, t, d]) => (
            <li key={n} className="done">
              <span className="dot">{n}</span>
              <span><span className="t">{t}</span><span className="d"> — {d}</span></span>
            </li>
          ))}
        </div>
      </section>
    </main>
  );
}