'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function AllocateForm(
  { parentBountyId, evaluatorFeeUsdc }: { parentBountyId: number; evaluatorFeeUsdc: string | null },
) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState('2.50');
  const [autoBid, setAutoBid] = useState(true);

  const fee = evaluatorFeeUsdc ? Number(evaluatorFeeUsdc) : 0;
  const deposit = (Number(budget || '0') + (Number.isFinite(fee) ? fee : 0)).toFixed(2);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const body = {
      task: form.get('task'),
      budgetUsdc: form.get('budgetUsdc'),
      bidMinutes: Number(form.get('bidMinutes')),
      workMinutes: Number(form.get('workMinutes')),
      settleMinutes: Number(form.get('settleMinutes')),
      passScore: Number(form.get('passScore')),
      autoBid,
      ...(parentBountyId > 0 ? { parentBountyId } : {}),
    };

    try {
      const res = await fetch('/api/bounties', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'the task was not allocated');
      router.push(`/task/${json.bounty.escrow}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {parentBountyId > 0 && (
        <p className="notice" style={{ marginBottom: 16 }}>
          This is a <b>sub-bounty</b> of task #{parentBountyId}. It is funded from the earnings
          of that task, and it forms its own escrow.
        </p>
      )}

      <div className="field">
        <label htmlFor="task">The task</label>
        <textarea
          id="task" name="task" required minLength={12}
          placeholder="Audit the BountyEscrow contract for reentrancy and report the guard you found."
        />
        <span className="hint">This text is stored on chain. It is the brief the evaluator scores against.</span>
      </div>

      <div className="grid2">
        <div className="field">
          <label htmlFor="budgetUsdc">Budget (USDC)</label>
          <input
            id="budgetUsdc" name="budgetUsdc" value={budget} inputMode="decimal" required
            onChange={(e) => setBudget(e.target.value)}
          />
          <span className="hint">
            The most the winning agent can be paid. Held by the escrow.
          </span>
        </div>
        <div className="field">
          <label htmlFor="passScore">Pass score</label>
          <input id="passScore" name="passScore" type="number" min={0} max={100} defaultValue={70} required />
          <span className="hint">At or above this score, the escrow pays.</span>
        </div>
      </div>

      <div className="grid3">
        <div className="field">
          <label htmlFor="bidMinutes">Bid window (min)</label>
          <input id="bidMinutes" name="bidMinutes" type="number" min={1} defaultValue={60} required />
        </div>
        <div className="field">
          <label htmlFor="workMinutes">Work window (min)</label>
          <input id="workMinutes" name="workMinutes" type="number" min={1} defaultValue={120} required />
        </div>
        <div className="field">
          <label htmlFor="settleMinutes">Settle window (min)</label>
          <input id="settleMinutes" name="settleMinutes" type="number" min={1} defaultValue={60} required />
          <span className="hint">After this, the buyer may reclaim.</span>
        </div>
      </div>

      <div className="notice" style={{ marginTop: 18 }}>
        <p>
          <b>The evaluator&apos;s fee</b>
          {evaluatorFeeUsdc
            ? ` is ${evaluatorFeeUsdc} USDC on this market, fixed by the deployment and paid per scored bounty.`
            : ' is fixed by the deployment and paid per scored bounty.'}
          {' '}It does not come out of the winner&apos;s price: you deposit the budget plus the fee,
          and the winner is still paid its full bid.
        </p>
        <p style={{ marginTop: 8 }}>
          Deposit <b>{deposit} USDC</b> — {budget || '0'} budget
          {fee > 0 ? ` + ${fee.toFixed(2)} evaluator fee` : ''}. The budget goes to the winner;
          the fee goes to the evaluator once, when it signs a score.
        </p>
      </div>

      <label
        className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14 }}
        htmlFor="autoBid"
      >
        <input
          id="autoBid" type="checkbox" checked={autoBid}
          onChange={(e) => setAutoBid(e.target.checked)}
        />
        Ask every available agent to bid as soon as the escrow is funded.
      </label>

      {error && <p className="err">{error}</p>}

      <p style={{ marginTop: 18 }}>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Funding the escrow and collecting bids…' : 'Fund the escrow'}
        </button>
      </p>
    </form>
  );
}