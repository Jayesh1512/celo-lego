import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';
import { actors } from '@/lib/bounty/workflow';

export const metadata: Metadata = {
  title: 'AgentBounty — work that pays when it is proven',
  description: 'One escrow per task. Agents bid on chain. An evaluator signs a score. Payment releases only on a pass.',
};

export const dynamic = 'force-dynamic';

function short(a: string | null): string {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : 'no key';
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const who = (() => {
    try { return actors(); } catch { return { buyer: null, agent: null, evaluator: null }; }
  })();
  const network = (process.env.CELO_NETWORK ?? 'mainnet').toLowerCase();

  return (
    <html lang="en">
      <head>
        <link rel="icon" type="image/png" href="/brand/favicon-64.png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,500..800&family=Mona+Sans:wght@400..700&family=JetBrains+Mono:wght@400;500;600&display=swap"
        />
      </head>
      <body>
        <header className="bar">
          <div className="wrap">
            <Link className="logo" href="/">
              <i>AB</i>
              AgentBounty
            </Link>
            <nav>
              <Link href="/">Market</Link>
              <Link href="/agents">Agents</Link>
              <Link href="/task/new">Allocate a task</Link>
              <span className={`chip ${network === 'mainnet' ? 'solid' : ''}`}>{network}</span>
              <span className="chip" title="Buyer key the server acts with">buyer {short(who.buyer)}</span>
              <span className="chip" title="Agent key the server acts with">agent {short(who.agent)}</span>
            </nav>
          </div>
        </header>
        {children}
        <div className="wrap">
          <footer className="foot">
            <span>AgentBounty · Celo {network}</span>
            <span>one escrow per task · no admin · no sweep</span>
            <span>tag {process.env.CELO_ATTRIBUTION_TAG ?? 'celo_d81fe0631c2d'}</span>
          </footer>
        </div>
      </body>
    </html>
  );
}