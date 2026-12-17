import { describe, expect, it } from 'vitest';

import { formatCost, formatTokens, formatUtilization, limitLabel, limitStatus, periodStart, relativeTime, resetText, totalTokens } from './format';

const now = new Date(2026, 11, 16, 15, 30);

describe('usage formatting', () => {
  it('starts each period where the user is', () => {
    expect(periodStart('today', now)).toEqual(new Date(2026, 11, 16));
    expect(periodStart('7d', now)?.getTime()).toBe(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    expect(periodStart('30d', now)?.getTime()).toBe(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(periodStart('all', now)).toBeNull();
  });

  it('never shows a count that was not reported as zero', () => {
    expect(formatTokens(null)).toBe('Not reported');
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(8944)).toBe('8,944');
    expect(formatTokens(15_594)).toBe('15.6K');
    expect(formatTokens(554_308)).toBe('554K');
    expect(formatTokens(1_595_290)).toBe('1.6M');
  });

  it('adds up only the counts that were reported', () => {
    expect(totalTokens({ input: 10, output: 20, cacheRead: null, cacheWrite: 5, reasoning: 7 })).toBe(35);
    expect(totalTokens({ input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: 3 })).toBeNull();
  });

  it('shows the cost as an estimate, and says when it covers only some turns', () => {
    expect(formatCost(1.234, 2, 2)).toEqual({ label: '≈ $1.23', detail: null });
    expect(formatCost(0.004, 1, 1).label).toBe('≈ <$0.01');
    expect(formatCost(0.5, 3, 1)).toEqual({ label: '≈ $0.50', detail: 'Estimate for 1 of 3 turns' });
    expect(formatCost(null, 3, 0)).toEqual({ label: 'Not reported', detail: null });
  });

  it('names the limits of both providers', () => {
    expect(limitLabel({ rateLimitType: 'five_hour', windowMinutes: null, limitName: null })).toBe('5-hour limit');
    expect(limitLabel({ rateLimitType: 'seven_day_opus', windowMinutes: null, limitName: null })).toBe('Weekly Opus limit');
    expect(limitLabel({ rateLimitType: 'codex_primary', windowMinutes: 300, limitName: null })).toBe('5-hour limit');
    expect(limitLabel({ rateLimitType: 'codex_secondary', windowMinutes: 10080, limitName: 'GPT-5' })).toBe('GPT-5 · Weekly limit');
    expect(limitLabel({ rateLimitType: 'codex', windowMinutes: null, limitName: null })).toBe('codex');
  });

  it('reads the status of both providers, also from earlier readings', () => {
    expect(limitStatus('allowed').tone).toBe('ok');
    expect(limitStatus('available').tone).toBe('ok');
    expect(limitStatus('allowed_warning').label).toBe('Near limit');
    expect(limitStatus('rejected').label).toBe('Limit reached');
    expect(limitStatus('limited').label).toBe('Limit reached');
    expect(limitStatus(null).tone).toBe('unknown');
  });

  it('shows how much of a limit is used only when it was reported', () => {
    expect(formatUtilization(0.8)).toBe('80% used');
    expect(formatUtilization(null)).toBeNull();
    expect(formatUtilization(Number.NaN)).toBeNull();
  });

  it('says when a limit resets, and when a reading is older than its window', () => {
    const inThreeHours = now.getTime() / 1000 + 3 * 60 * 60;
    expect(resetText(inThreeHours, now)).toMatch(/^Resets .+ \(in 3 h\)$/);
    expect(resetText(now.getTime() / 1000 - 60, now)).toBe('Reset since this reading');
    expect(resetText(null, now)).toBe('Reset time not reported');
  });

  it('says how long ago something happened', () => {
    expect(relativeTime(new Date(now.getTime() - 5 * 60_000), now)).toBe('5 min ago');
    expect(relativeTime(new Date(now.getTime() + 3 * 24 * 60 * 60_000), now)).toBe('in 3 days');
    expect(relativeTime(now, now)).toBe('now');
  });
});
