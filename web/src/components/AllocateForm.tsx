'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function AllocateForm({ parentBountyId }: { parentBountyId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          <input id="budgetUsdc" name="budgetUsdc" defaultValue="2.50" inputMode="decimal" required />
          <span className="hint">Pulled from the buyer and held by the escrow.</span>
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

      {error && <p className="err">{error}</p>}

      <p style={{ marginTop: 18 }}>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Funding the escrow…' : 'Fund the escrow'}
        </button>
      </p>
    </form>
  );
}