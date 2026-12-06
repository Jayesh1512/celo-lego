import Link from 'next/link';
import { AllocateForm } from '@/components/AllocateForm';

export const dynamic = 'force-dynamic';

export default async function NewTask({ searchParams }: { searchParams: Promise<{ parent?: string }> }) {
  const { parent } = await searchParams;
  const parentBountyId = Number(parent ?? 0) || 0;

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
          winner or the buyer.
        </p>
      </section>

      <div className="panel" style={{ maxWidth: 720 }}>
        <header><h3>Allocate</h3><span className="sub">step 1 of 7</span></header>
        <div className="body">
          <AllocateForm parentBountyId={parentBountyId} />
        </div>
      </div>
    </main>
  );
}