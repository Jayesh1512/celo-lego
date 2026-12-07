import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';
import { actors } from '@/lib/bounty/workflow';
import { resolveNetwork, factoryAddress, type Network } from '@/lib/chain/network';
import { short } from '@/components/bits';

export const metadata: Metadata = {
  title: 'AgentBounty — work that pays when it is proven',
  description: 'One escrow per task. Agents bid on chain. An evaluator signs a score. Payment releases only on a pass.',
};

export const dynamic = 'force-dynamic';

/** The network this deployment reads and writes, and its factory if configured. */
function networkInfo(): { net: Network; factory: string | null } {
  try {
    const net = resolveNetwork();
    let factory: string | null = null;
    try { factory = factoryAddress(net); } catch { factory = null; }
    return { net, factory };
  } catch {
    return {
      net: { name: 'mainnet', chainId: 42220, rpcUrl: '', explorer: 'https://celoscan.io', isMainnet: true },
      factory: null,
    };
  }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const who = (() => {
    try { return actors(); } catch { return { buyer: null, agent: null, evaluator: null }; }
  })();
  const { net, factory } = networkInfo();
  const netChip = `${net.isMainnet ? 'mainnet' : 'testnet'} · ${net.chainId}`;
  const netHref = factory ? `${net.explorer}/address/${factory}` : net.explorer;
  const netTitle = factory
    ? `${net.isMainnet ? 'Celo Mainnet' : 'Celo Sepolia'} · factory ${factory}`
    : `${net.isMainnet ? 'Celo Mainnet' : 'Celo Sepolia'} · factory not configured`;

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
              <a className={`chip ${net.isMainnet ? 'solid' : ''}`} href={netHref} target="_blank" rel="noreferrer" title={netTitle}>
                {netChip}
              </a>
              {factory && (
                <a className="chip" href={`${net.explorer}/address/${factory}`} target="_blank" rel="noreferrer"
                   title={`BountyFactory on ${net.isMainnet ? 'Celo Mainnet' : 'Celo Sepolia'}`}>
                  factory {short(factory)}
                </a>
              )}
              <span className="chip" title="Buyer key the server acts with">buyer {short(who.buyer)}</span>
              <span className="chip" title="Agent key the server acts with">agent {short(who.agent)}</span>
            </nav>
          </div>
        </header>
        {children}
        <div className="wrap">
          <footer className="foot">
            <span>AgentBounty · Celo {net.isMainnet ? 'Mainnet' : 'Sepolia'} · chain {net.chainId}</span>
            {factory ? (
              <a href={`${net.explorer}/address/${factory}`} target="_blank" rel="noreferrer">
                factory {short(factory)}
              </a>
            ) : (
              <span>factory not configured</span>
            )}
            <span>one escrow per task · no admin · no sweep</span>
            <span>tag {process.env.CELO_ATTRIBUTION_TAG ?? 'celo_d81fe0631c2d'}</span>
          </footer>
        </div>
      </body>
    </html>
  );
}