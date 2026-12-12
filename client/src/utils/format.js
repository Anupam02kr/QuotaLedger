export function formatUsd(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount || 0));
}

export function formatNumber(n) {
  return new Intl.NumberFormat('en-US').format(Number(n || 0));
}

export function formatTimestamp(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const OUTCOME_STYLES = {
  ALLOWED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  DOWNGRADED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  RATE_LIMITED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  QUOTA_EXCEEDED: 'bg-red-500/15 text-red-300 border-red-500/30',
};

export const ANOMALY_STYLES = {
  BURN_SPIKE: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  RETRY_STORM: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  NEAR_CAP_80: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
  CAP_EXCEEDED: 'bg-red-500/15 text-red-300 border-red-500/30',
};
