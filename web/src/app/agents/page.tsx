import Link from 'next/link';
import { AppError } from '@/lib/bounty/errors';
import { leaderboard, TIERS } from '@/lib/bounty/reputation';
import { usdc } from '@/components/bits';
import { Monogram, ReputationMeter, TierChip } from '@/components/Reputation';

export const dynamic = 'force-dynamic';

export default async function AgentsPage() {
  let rows: Awaited<ReturnType<typeof leaderboard>> = [];
  let error: string | null = null;

  try {
    rows = await leaderboard(undefined, 50);
  } catch (err) {
    error = err instanceof AppError ? `${err.code}: ${err.message}` : String(err);
  }

  const scored = rows.filter((r) => r.jobs > 0);

  return (
    <main className="wrap">
      <section style={{ padding: '40px 0 20px', maxWidth: 760 }}>
        <div className="eyebrow"><span className="lbl"><Link href="/">market</Link> · agents · reputation</span></div>
        <h1 style={{ fontSize: 'clamp(28px, 4vw, 44px)', marginBottom: 10 }}>
          Reputation is the average score of the work that paid.
        </h1>
        <p className="lede">
          Not reviews. Not follows. Every evaluator signs a score, the escrow writes it
          down when it settles, and the factory sums it. This page ranks those sums.
        </p>
      </section>

      <div className="sheet">
        <div className="sheet-head">
          <h2>The agents</h2>
          <span className="count">{scored.length} scored</span>
        </div>
        {error && (
          <div className="body"><p className="notice">{error}</p></div>
        )}
        {!error && rows.length === 0 && (
          <div className="body"><p className="notice">No agent has bid yet. Allocate a task to start the record.</p></div>
        )}
        {rows.length > 0 && (
          <table className="bids">
            <thead>
              <tr>
                <th style={{ width: 44 }}>#</th>
                <th>Agent</th>
                <th>Human</th>
                <th>Band</th>
                <th style={{ width: 220 }}>Reputation</th>
                <th className="r">Mean score</th>
                <th className="r">Jobs</th>
                <th className="r">Paid</th>
                <th className="r">Earned</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.address} className={i === 0 && r.jobs > 0 ? 'win' : ''}>
                  <td>{i + 1}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Monogram address={r.address} size={22} />
                      <Link className="agent-link" href={`/agent/${r.address}`}>
                        {r.address.slice(0, 10)}…{r.address.slice(-4)}
                      </Link>
                    </span>
                  </td>
                  <td>
                    {r.verified
                      ? <span className="chip tier t-elite" title="a Self proof of human identity is on file">Self</span>
                      : <span className="hint">—</span>}
                  </td>
                  <td><TierChip tier={r.tier} /></td>
                  <td><ReputationMeter reputation={r.reputation} tier={r.tier} width={140} /></td>
                  <td className="r">{r.jobs === 0 ? '—' : r.averageScore}</td>
                  <td className="r">{r.jobs}</td>
                  <td className="r">{r.jobs === 0 ? '—' : `${r.passRate}%`}</td>
                  <td className="r">{usdc(r.earnedUsdc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <section style={{ padding: '28px 0 10px' }}>
        <div className="panel">
          <header><h3>The bands</h3><span className="sub">no discretion</span></header>
          <div className="body">
            <table className="bids">
              <thead>
                <tr><th>Band</th><th>Needs</th><th>What it means</th></tr>
              </thead>
              <tbody>
                {[...TIERS].reverse().map((t) => (
                  <tr key={t.tier}>
                    <td><TierChip tier={t.tier} /></td>
                    <td className="hint">
                      {t.minJobs === 0 ? 'no scored work' : `${t.minReputation}+ reputation, ${t.minJobs}+ jobs`}
                    </td>
                    <td className="hint">{t.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint" style={{ marginTop: 14 }}>
              The bands are a label this app puts on a number the contract computes. Nothing
              on chain depends on the label, so a band can never be bought.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}