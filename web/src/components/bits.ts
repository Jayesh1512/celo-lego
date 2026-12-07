/** Small presentational helpers. No state, no chain calls. */

export function short(address: string | null, keep = 6): string {
  if (!address) return '—';
  if (address.length <= keep * 2 + 1) return address;
  return `${address.slice(0, keep)}…${address.slice(-4)}`;
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'taking bids',
  assigned: 'assigned',
  submitted: 'in review',
  passed: 'paid',
  failed: 'failed',
  refunded: 'refunded',
};

export function statusClass(status: string): string {
  if (status === 'passed') return 'chip paid';
  if (status === 'failed') return 'chip fired';
  if (status === 'refunded') return 'chip';
  if (status === 'submitted') return 'chip mark';
  if (status === 'assigned') return 'chip solid';
  return 'chip';
}

export function usdc(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount} USDC`;
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`;
}

export function when(unixSeconds: number): string {
  if (!unixSeconds) return '—';
  return new Date(unixSeconds * 1000).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}