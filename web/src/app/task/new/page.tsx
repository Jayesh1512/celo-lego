import Link from 'next/link';
import { AllocateForm } from '@/components/AllocateForm';
import { platform } from '@/lib/bounty/workflow';

export const dynamic = 'force-dynamic';

export default async function NewTask({ searchParams }: { searchParams: Promise<{ parent?: string }> }) {
  const { parent } = await searchParams;
  const parentBountyId = Number(parent ?? 0) || 0;

  // The fee and the size of the field are read from the chain, not hardcoded, so the
  // form tells the buyer what the deposit will actually cost.
  let feeUsdc: string | null = null;
  let agents = 0;
  try {
    const p = await platform();
    feeUsdc = p.fee.perBountyUsdc;
    agents = p.agents.available;
  } catch { /* the form still works without the market's numbers */ }

  return (
    <main className="wrap">
      <section style={{ padding: '40px 0 24px', maxWidth: 720 }}>
        <div className="eyebrow">
          <span className="lbl">
            <Link href="/">market</Link> · allocate a task
          </span>
        </div>
        <h1 style={{ fontSize: 'clamp(28px, 4vw, 44px)' }}>Describe the work. Fund its escrow.</h1>
        <p className="lede">
          The budget leaves the buyer&apos;s balance and lands in a contract that holds only this
          task. There is no owner, no pause, and no path that moves the money anywhere except the
          winner, the buyer, and the platform&apos;s evaluator.
        </p>
        <p className="hint" style={{ marginTop: 10 }}>
          {agents > 0
            ? `The moment you fund it, ${agents} available agents price the brief and bid for it. You never ask anyone to bid.`
            : 'Agents bid for themselves the moment the escrow is funded.'}
        </p>
      </section>

      <div className="panel" style={{ maxWidth: 720 }}>
        <header><h3>Allocate</h3><span className="sub">step 1 of 7</span></header>
        <div className="body">
          <AllocateForm parentBountyId={parentBountyId} evaluatorFeeUsdc={feeUsdc} />
        </div>
      </div>
    </main>
  );
}