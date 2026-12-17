import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentChanges, AgentGitHub } from '../api/contracts';
import { ApiError } from '../api/client';
import { EnvironmentsTab as Tab, REFRESH_MILLISECONDS, type EnvironmentsApi } from './EnvironmentsTab';

const pullRequest = { number: 12, title: 'Add the cart', state: 'open' as const, draft: false, url: 'https://github.com/acme/shop/pull/12', baseBranch: 'main', headBranch: 'feat/cart', headSha: 'abc' };

function github(fields: Partial<AgentGitHub> = {}): AgentGitHub {
  return {
    repository: { fullName: 'acme/shop', url: 'https://github.com/acme/shop', defaultBranch: 'main' },
    branch: 'feat/cart',
    pullRequest,
    checks: { state: 'failing', runs: [{ name: 'tests', state: 'failing', url: 'https://ci/tests' }, { name: 'lint', state: 'passing', url: '' }] },
    problem: null,
    checkedAt: '2026-12-16T10:00:00Z',
    ...fields,
  };
}

const changes: AgentChanges = {
  base: { name: 'main', commit: 'abc' },
  files: [
    { path: 'app/cart.py', status: 'modified', additions: 2, deletions: 1, binary: false },
    { path: 'logo.png', status: 'added', additions: 0, deletions: 0, binary: true },
  ],
  truncated: false,
  problem: null,
};

function EnvironmentsTab(props: { api: EnvironmentsApi; projectId: string; agentId: string }) {
  return <Tab {...props} promotions={[]} onPromotionChange={vi.fn()} />;
}

function fakeApi(fields: Partial<EnvironmentsApi> = {}): EnvironmentsApi {
  return {
    agentGitHub: vi.fn(async () => github()),
    agentChanges: vi.fn(async () => changes),
    agentFileDiff: vi.fn(async (_projectId: string, _agentId: string, path: string) => ({ path, patch: 'diff --git a/x b/x\n@@ -1 +1 @@\n-total = 0\n+total = 2', truncated: false, binary: false })),
    agentPromotions: vi.fn(async () => ({ repositoryId: null, repository: null, transitions: [], problem: { code: 'no_environments', message: 'This project has no environments yet.' }, checkedAt: '2026-12-16T10:00:00Z' })),
    requestPromotion: vi.fn(),
    decidePromotion: vi.fn(),
    openPromotion: vi.fn(),
    ...fields,
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('Environments tab', () => {
  it('shows the pull request of the branch and which checks fail', async () => {
    render(<EnvironmentsTab api={fakeApi()} projectId="project-1" agentId="agent-1" />);
    expect(await screen.findByRole('link', { name: /#12 Add the cart/ })).toHaveAttribute('href', 'https://github.com/acme/shop/pull/12');
    expect(screen.getByText('Some checks fail')).toBeInTheDocument();
    expect(screen.getByLabelText('Failed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'tests' })).toHaveAttribute('href', 'https://ci/tests');
    expect(screen.getByText('Open')).toBeInTheDocument();
  });

  it('says why GitHub cannot be shown', async () => {
    const api = fakeApi({ agentGitHub: vi.fn(async () => github({ pullRequest: null, checks: null, problem: { code: 'signed_out', message: 'Sign in with gh auth login to see GitHub here.' } })) });
    render(<EnvironmentsTab api={api} projectId="project-1" agentId="agent-1" />);
    expect(await screen.findByText('Sign in with gh auth login to see GitHub here.')).toBeInTheDocument();
    // The changes come from Git, so they are still there.
    expect(screen.getByText('app/cart.py')).toBeInTheDocument();
  });

  it('says when the branch has no pull request, or the request fails', async () => {
    const api = fakeApi({
      agentGitHub: vi.fn(async () => github({ pullRequest: null, checks: null })),
      agentChanges: vi.fn(async () => { throw new ApiError('database_unavailable', 'The local database is temporarily unavailable.', 503); }),
    });
    render(<EnvironmentsTab api={api} projectId="project-1" agentId="agent-1" />);
    expect(await screen.findByText(/No pull request for/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'acme/shop' })).toBeInTheDocument();
    expect(await screen.findByText('The local database is temporarily unavailable.')).toBeInTheDocument();
  });

  it('opens the diff of a changed file', async () => {
    const api = fakeApi();
    render(<EnvironmentsTab api={api} projectId="project-1" agentId="agent-1" />);
    expect(await screen.findByText(/2 files changed from/)).toBeInTheDocument();
    expect(screen.getByText('Binary')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /app\/cart\.py/ }));
    const diff = await screen.findByLabelText('Diff of app/cart.py');
    expect(diff).toHaveTextContent('-total = 0');
    expect(diff.querySelector('.diff-added')).toHaveTextContent('+total = 2');
    // The header repeats the row.
    expect(diff).not.toHaveTextContent('diff --git');
    expect(api.agentFileDiff).toHaveBeenCalledWith('project-1', 'agent-1', 'app/cart.py');
  });

  it('asks GitHub again on its own and when the user wants', async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    render(<EnvironmentsTab api={api} projectId="project-1" agentId="agent-1" />);
    await act(async () => { await Promise.resolve(); });
    expect(api.agentGitHub).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(REFRESH_MILLISECONDS); await Promise.resolve(); });
    expect(api.agentGitHub).toHaveBeenCalledTimes(2);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh from GitHub' }));
    expect(api.agentGitHub).toHaveBeenCalledTimes(3);
    // The promotions are asked again with the rest.
    await act(async () => { await Promise.resolve(); });
    expect(api.agentPromotions).toHaveBeenCalledTimes(3);
  });
});
