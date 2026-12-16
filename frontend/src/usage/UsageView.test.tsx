import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ProjectUsage, UsageTotals } from '../api/contracts';
import { UsageView } from './UsageView';

const project = { id: 'project-1', name: 'Alpha' };

function totals(fields: Partial<UsageTotals> = {}): UsageTotals {
  return { turns: 2, tokens: { input: 15, output: 30, cacheRead: 100, cacheWrite: 5, reasoning: null }, estimatedCostUsd: 0.75, turnsWithCost: 2, ...fields };
}

const codexTotals = totals({ turns: 1, tokens: { input: 300, output: 120, cacheRead: 1900, cacheWrite: 0, reasoning: 10 }, estimatedCostUsd: null, turnsWithCost: 0 });
const inOneHour = Math.round(Date.now() / 1000) + 60 * 60;

const usage: ProjectUsage = {
  totals: totals({ turns: 3, turnsWithCost: 2 }),
  providers: [{ provider: 'Claude Code', ...totals() }, { provider: 'Codex', ...codexTotals }],
  agents: [{ agentId: 'agent-1', agentName: 'Builder', provider: 'Claude Code', ...totals() }],
  sessions: [{ sessionId: 'session-1', agentId: 'agent-1', agentName: 'Builder', provider: 'Claude Code', firstTurnAt: new Date().toISOString(), lastTurnAt: new Date().toISOString(), ...totals() }],
  turns: [{ id: 'turn-1', occurredAt: new Date().toISOString(), agentId: 'agent-2', agentName: 'Reviewer', sessionId: 'session-2', provider: 'Codex', outcome: 'failed', tokens: codexTotals.tokens, estimatedCostUsd: null }],
  rateLimits: [
    { provider: 'Claude Code', rateLimitType: 'seven_day', status: 'allowed_warning', utilization: 0.8, resetsAt: inOneHour, windowMinutes: null, limitName: null, reportedAt: new Date().toISOString() },
    { provider: 'Claude Code', rateLimitType: 'five_hour', status: 'allowed', utilization: null, resetsAt: inOneHour, windowMinutes: null, limitName: null, reportedAt: new Date().toISOString() },
    { provider: 'Codex', rateLimitType: 'codex_primary', status: 'allowed', utilization: 0.25, resetsAt: Math.round(Date.now() / 1000) - 60, windowMinutes: 300, limitName: null, reportedAt: new Date().toISOString() },
  ],
};

describe('usage view', () => {
  it('separates what is measured, what is estimated and what is not reported', async () => {
    render(<UsageView api={{ usage: async () => usage }} project={project} projects={[project]} revision={0} onChooseProject={vi.fn()} />);

    const table = await screen.findByRole('table', { name: 'Tokens by provider' });
    const codex = within(table).getByRole('row', { name: /^Codex/ });
    expect(within(codex).getByText('Not reported')).toHaveClass('usage-missing');
    const claude = within(table).getByRole('row', { name: /^Claude Code/ });
    expect(within(claude).getByText('≈ $0.75')).toHaveClass('usage-estimate');
    // Reasoning that Claude Code did not report is not zero.
    expect(within(claude).getAllByText('Not reported')).toHaveLength(1);
    expect(within(table).getByRole('row', { name: /^All providers/ })).toBeInTheDocument();
    expect(screen.getByText(/It is not what your subscription bills/)).toBeInTheDocument();
    expect(screen.getByText(/Reviewer/).closest('li')).toHaveClass('outcome-failed');
  });

  it('shows each limit with its reset, and no percentage that was not reported', async () => {
    render(<UsageView api={{ usage: async () => usage }} project={project} projects={[project]} revision={0} onChooseProject={vi.fn()} />);

    const weekly = (await screen.findByText('Weekly limit')).closest('article') as HTMLElement;
    expect(within(weekly).getByText('Near limit')).toBeInTheDocument();
    expect(within(weekly).getByText('80% used')).toBeInTheDocument();
    expect(within(weekly).getByText(/^Resets .+\(in 1 h\)$/)).toBeInTheDocument();
    const fiveHours = screen.getAllByText('5-hour limit').map((label) => label.closest('article') as HTMLElement);
    expect(within(fiveHours[0]).getByText('Usage not reported')).toBeInTheDocument();
    expect(within(fiveHours[0]).queryByRole('meter')).toBeNull();
    // A reading from a window that already ended says nothing now.
    expect(within(fiveHours[1]).getByText('Window ended')).toBeInTheDocument();
    expect(within(fiveHours[1]).queryByText('25% used')).toBeNull();
  });

  it('asks again for the chosen period and when new usage arrives', async () => {
    const load = vi.fn(async () => usage);
    const { rerender } = render(<UsageView api={{ usage: load }} project={project} projects={[project]} revision={0} onChooseProject={vi.fn()} />);
    await screen.findByRole('table', { name: 'Tokens by provider' });
    const firstSince = (load.mock.calls[0] as unknown[])[1] as Date;
    expect(Date.now() - firstSince.getTime()).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000 - 1000);

    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('project-1', null));

    rerender(<UsageView api={{ usage: load }} project={project} projects={[project]} revision={1} onChooseProject={vi.fn()} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  });

  it('says when nothing was used in the period', async () => {
    const empty: ProjectUsage = { totals: totals({ turns: 0, tokens: { input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null }, estimatedCostUsd: null, turnsWithCost: 0 }), providers: [], agents: [], sessions: [], turns: [], rateLimits: [] };
    render(<UsageView api={{ usage: async () => empty }} project={project} projects={[project]} revision={0} onChooseProject={vi.fn()} />);

    expect(await screen.findByText('No turns in this period.')).toBeInTheDocument();
    expect(screen.getByText(/No provider has reported a limit/)).toBeInTheDocument();
  });

  it('says when the usage could not be loaded, and tries again', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(usage);
    render(<UsageView api={{ usage: load }} project={project} projects={[project]} revision={0} onChooseProject={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }));

    expect(await screen.findByRole('table', { name: 'Tokens by provider' })).toBeInTheDocument();
  });

  it('never adds up projects: with all of them, it asks for one', () => {
    const onChooseProject = vi.fn();
    const load = vi.fn();
    render(<UsageView api={{ usage: load }} project={null} projects={[project, { id: 'project-2', name: 'Beta' }]} revision={0} onChooseProject={onChooseProject} />);

    fireEvent.click(screen.getByRole('button', { name: /Beta/ }));

    expect(onChooseProject).toHaveBeenCalledWith('project-2');
    expect(load).not.toHaveBeenCalled();
  });
});
