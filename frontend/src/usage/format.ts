import type { RateLimitReading, TokenCounts, TurnOutcome } from '../api/contracts';

export type UsagePeriod = 'today' | '7d' | '30d' | 'all';

export const usagePeriods: Array<{ id: UsagePeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'all', label: 'All time' },
];

export const NOT_REPORTED = 'Not reported';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a period begins. Today begins at midnight where the user is. */
export function periodStart(period: UsagePeriod, now = new Date()): Date | null {
  if (period === 'all') return null;
  if (period === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(now.getTime() - (period === '7d' ? 7 : 30) * DAY_MS);
}

/** A count that the provider measured, or that it did not report: never a zero in its place. */
export function formatTokens(value: number | null): string {
  if (value === null) return NOT_REPORTED;
  if (value < 10_000) return value.toLocaleString('en-US');
  if (value < 1_000_000) return `${trim(value / 1_000)}K`;
  return `${trim(value / 1_000_000)}M`;
}

function trim(value: number): string {
  return value >= 100 ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, '');
}

/** Everything that the model read and wrote. The reasoning is already part of the output. */
export function totalTokens(tokens: TokenCounts): number | null {
  const known = [tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite].filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
}

export type CostPresentation = { label: string; detail: string | null };

/** An estimate at API prices. It is not what a subscription bills. */
export function formatCost(value: number | null, turns: number, turnsWithCost: number): CostPresentation {
  if (value === null || turnsWithCost === 0) return { label: NOT_REPORTED, detail: null };
  const label = value < 0.01 ? '≈ <$0.01' : `≈ $${value.toFixed(2)}`;
  return { label, detail: turnsWithCost < turns ? `Estimate for ${turnsWithCost} of ${turns} turns` : null };
}

const LIMIT_TYPES: Record<string, string> = {
  five_hour: '5-hour limit',
  seven_day: 'Weekly limit',
  seven_day_opus: 'Weekly Opus limit',
  seven_day_sonnet: 'Weekly Sonnet limit',
  overage: 'Extra usage',
};

function windowLabel(minutes: number): string {
  if (minutes === 7 * 24 * 60) return 'Weekly limit';
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day limit`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour limit`;
  return `${minutes}-minute limit`;
}

export function limitLabel(reading: Pick<RateLimitReading, 'rateLimitType' | 'windowMinutes' | 'limitName'>): string {
  const known = reading.rateLimitType ? LIMIT_TYPES[reading.rateLimitType] : undefined;
  const label = known ?? (reading.windowMinutes ? windowLabel(reading.windowMinutes) : reading.rateLimitType ?? 'Limit');
  return reading.limitName ? `${reading.limitName} · ${label}` : label;
}

export type LimitTone = 'ok' | 'warning' | 'reached' | 'unknown';

/** Earlier readings of Codex said `available` and `limited`. */
export function limitStatus(status: string | null): { label: string; tone: LimitTone } {
  if (status === 'allowed' || status === 'available') return { label: 'Within limit', tone: 'ok' };
  if (status === 'allowed_warning') return { label: 'Near limit', tone: 'warning' };
  if (status === 'rejected' || status === 'limited') return { label: 'Limit reached', tone: 'reached' };
  return { label: 'Status not reported', tone: 'unknown' };
}

/** How much of the limit is used, only when the provider said it. */
export function formatUtilization(utilization: number | null): string | null {
  if (utilization === null || !Number.isFinite(utilization) || utilization < 0) return null;
  return `${Math.round(utilization * 100)}% used`;
}

export function relativeTime(target: Date, now = new Date()): string {
  const minutes = Math.round((target.getTime() - now.getTime()) / 60_000);
  const size = Math.abs(minutes);
  const amount = size < 60 ? `${size} min` : size < 48 * 60 ? `${Math.round(size / 60)} h` : `${Math.round(size / (24 * 60))} days`;
  if (size === 0) return 'now';
  return minutes > 0 ? `in ${amount}` : `${amount} ago`;
}

/** When the window of a limit begins again. A reading from before that time says nothing now. */
export function resetText(resetsAt: number | null, now = new Date()): string {
  if (resetsAt === null) return 'Reset time not reported';
  const reset = new Date(resetsAt * 1000);
  if (reset.getTime() <= now.getTime()) return 'Reset since this reading';
  const when = reset.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `Resets ${when} (${relativeTime(reset, now)})`;
}

export const outcomeLabels: Record<TurnOutcome, string> = {
  completed: 'Completed',
  failed: 'Failed',
  interrupted: 'Stopped',
  unknown: 'Earlier turn',
};
