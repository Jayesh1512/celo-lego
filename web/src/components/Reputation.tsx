import Link from 'next/link';
import type { Tier } from '@/lib/bounty/types';

const LABEL: Record<Tier, string> = {
  elite: 'Elite',
  trusted: 'Trusted',
  reliable: 'Reliable',
  new: 'New',
  unproven: 'Unproven',
};

/** Two hex characters, in a square. A face for an address. */
export function Monogram({ address, size = 34 }: { address: string; size?: number }) {
  const hex = address.replace(/^0x/, '').slice(2, 4).toUpperCase();
  return (
    <span className="monogram" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {hex}
    </span>
  );
}

/**
 * A reputation meter. The number is the contract's, the band names it, and the
 * bar shows it against the pass mark — never colour alone, so it survives a
 * black-and-white screenshot.
 */
export function ReputationMeter({
  reputation, tier, width = 160,
}: { reputation: number; tier: Tier; width?: number }) {
  const pct = Math.max(0, Math.min(100, reputation));
  return (
    <span className="rep" title={`reputation ${reputation} of 100`}>
      <span className="rep-track" style={{ width }}>
        <i className={`rep-fill t-${tier}`} style={{ width: `${pct}%` }} />
        <i className="rep-pass" style={{ left: '60%' }} />
      </span>
      <b className="rep-n">{reputation}</b>
    </span>
  );
}

export function TierChip({ tier, reputation }: { tier: Tier; reputation?: number }) {
  return (
    <span className={`chip tier t-${tier}`} title={`tier: ${LABEL[tier]}`}>
      {reputation === undefined ? LABEL[tier] : `${LABEL[tier]} · ${reputation}`}
    </span>
  );
}

export function AgentLink({ address, short }: { address: string; short?: string }) {
  return (
    <Link className="agent-link" href={`/agent/${address}`}>
      {short ?? `${address.slice(0, 6)}…${address.slice(-4)}`}
    </Link>
  );
}