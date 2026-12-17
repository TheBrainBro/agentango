import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Promotion, PromotionReview, PromotionReviewItem } from '../api/contracts';
import { ApiError } from '../api/client';
import { PromotionsPanel, type PromotionsApi } from './PromotionsPanel';

function promotion(fields: Partial<Promotion> = {}): Promotion {
  return {
    id: 'promotion-1',
    projectId: 'project-1',
    agentId: 'agent-1',
    repositoryId: 'repository-1',
    transitionId: 'to-production',
    sourceBranch: 'staging',
    targetBranch: 'main',
    requiresApproval: true,
    requestedBy: 'agent',
    summary: 'Ready for production.',
    status: 'awaiting_approval',
    note: '',
    pullRequest: null,
    createdAt: '2026-12-16T10:00:00Z',
    updatedAt: '2026-12-16T10:00:00Z',
    ...fields,
  };
}

function transition(fields: Partial<PromotionReviewItem> = {}): PromotionReviewItem {
  return {
    id: 'to-production',
    source: { key: 'staging', name: 'Staging', branch: 'staging' },
    target: { key: 'production', name: 'Production', branch: 'main' },
    requiresApproval: true,
    comparison: {
      aheadBy: 2,
      behindBy: 0,
      commits: [
        { sha: 'a'.repeat(40), title: 'Add the cart', author: 'ana', url: 'https://github.com/acme/shop/commit/a' },
        { sha: 'b'.repeat(40), title: 'Fix the total', author: 'ana', url: 'https://github.com/acme/shop/commit/b' },
      ],
      files: 3,
      additions: 10,
      deletions: 4,
      url: 'https://github.com/acme/shop/compare/main...staging',
    },
    checks: { state: 'passing', runs: [{ name: 'tests', state: 'passing', url: '' }] },
    pullRequest: null,
    promotion: null,
    problem: null,
    ...fields,
  };
}

function review(transitions: PromotionReviewItem[], fields: Partial<PromotionReview> = {}): PromotionReview {
  return { repositoryId: 'repository-1', repository: { fullName: 'acme/shop', url: 'https://github.com/acme/shop', defaultBranch: 'main' }, transitions, problem: null, checkedAt: '2026-12-16T10:00:00Z', ...fields };
}

function fakeApi(first: PromotionReview, fields: Partial<PromotionsApi> = {}): PromotionsApi {
  return {
    agentPromotions: vi.fn(async () => first),
    requestPromotion: vi.fn(async () => ({ promotion: promotion({ requestedBy: 'user', summary: '' }), problem: null, created: true })),
    decidePromotion: vi.fn(async () => ({ promotion: promotion({ status: 'opened', pullRequest: { number: 40, url: 'https://github.com/acme/shop/pull/40' } }), problem: null })),
    openPromotion: vi.fn(),
    ...fields,
  };
}

function renderPanel(api: PromotionsApi, promotions: Promotion[] = []) {
  const onPromotionChange = vi.fn();
  render(<PromotionsPanel api={api} projectId="project-1" agentId="agent-1" revision={0} promotions={promotions} onPromotionChange={onPromotionChange} />);
  return onPromotionChange;
}

describe('Promotions', () => {
  it('shows what a promotion would move, its checks, and asks for it', async () => {
    const api = fakeApi(review([transition()]));
    const onPromotionChange = renderPanel(api);
    const card = await screen.findByRole('listitem', { name: 'Staging to Production' });
    expect(within(card).getByText('Needs your approval')).toBeInTheDocument();
    expect(within(card).getByText(/2 commits, 3 files/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Compare on GitHub' })).toHaveAttribute('href', 'https://github.com/acme/shop/compare/main...staging');
    expect(within(card).getByText('Add the cart')).toBeInTheDocument();
    expect(within(card).getByText('All checks pass')).toBeInTheDocument();

    const request = within(card).getByRole('button', { name: 'Request promotion' });
    expect(request).toHaveClass('primary');
    fireEvent.click(request);
    expect(api.requestPromotion).toHaveBeenCalledWith('project-1', 'agent-1', 'to-production');
    await vi.waitFor(() => expect(onPromotionChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'awaiting_approval' })));
    expect(api.agentPromotions).toHaveBeenCalledTimes(2);
  });

  it('lets the user approve a promotion that waits, which opens its pull request', async () => {
    const api = fakeApi(review([transition({ promotion: promotion() })]));
    const onPromotionChange = renderPanel(api);
    expect(await screen.findByText('Asked by the agent. Waiting for your approval.')).toBeInTheDocument();
    expect(screen.getByText('Ready for production.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request promotion' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve and open pull request' }));
    expect(api.decidePromotion).toHaveBeenCalledWith('project-1', 'promotion-1', 'approve');
    await vi.waitFor(() => expect(onPromotionChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'opened' })));
  });

  it('follows what the event stream says over the last review', async () => {
    const live = promotion({ status: 'opened', pullRequest: { number: 40, url: 'https://github.com/acme/shop/pull/40' }, updatedAt: '2026-12-16T10:05:00Z' });
    renderPanel(fakeApi(review([transition({ promotion: promotion() })])), [live]);
    expect(await screen.findByText(/Merge it on GitHub when it is ready: Agentango never merges/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#40' })).toHaveAttribute('href', 'https://github.com/acme/shop/pull/40');
    expect(screen.queryByRole('button', { name: 'Approve and open pull request' })).not.toBeInTheDocument();
  });

  it('says why the pull request did not open, and tries again', async () => {
    const approved = promotion({ status: 'approved' });
    const api = fakeApi(review([transition({ promotion: approved })]), {
      openPromotion: vi.fn(async () => ({ promotion: approved, problem: { code: 'forbidden', message: 'GitHub refused it.' } })),
    });
    renderPanel(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Open pull request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('GitHub refused it.');
    expect(api.openPromotion).toHaveBeenCalledWith('project-1', 'promotion-1');
  });

  it('says when an action fails', async () => {
    const api = fakeApi(review([transition({ promotion: promotion() })]), {
      decidePromotion: vi.fn(async () => { throw new ApiError('validation_error', 'This promotion is not waiting for your approval.', 422); }),
    });
    renderPanel(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This promotion is not waiting for your approval.');
  });

  it('offers nothing to promote when the target has everything', async () => {
    const empty = transition({ requiresApproval: false, comparison: { aheadBy: 0, behindBy: 0, commits: [], files: 0, additions: 0, deletions: 0, url: '' }, checks: null });
    renderPanel(fakeApi(review([empty])));
    expect(await screen.findByText('Production has everything that Staging has.')).toBeInTheDocument();
    expect(screen.getByText('No approval needed')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says why there are no promotions to show', async () => {
    renderPanel(fakeApi(review([], { problem: { code: 'no_environments', message: 'This project has no environments yet. Add them in Edit project, Environments.' } })));
    expect(await screen.findByText(/This project has no environments yet/)).toBeInTheDocument();
  });

  it('a problem of one promotion does not hide the others', async () => {
    const broken = transition({ id: 'to-staging', source: { key: 'develop', name: 'Develop', branch: 'develop' }, target: { key: 'staging', name: 'Staging', branch: 'staging' }, comparison: null, checks: null, problem: { code: 'not_found', message: 'acme/shop has no branch staging or develop.' } });
    renderPanel(fakeApi(review([broken, transition()])));
    expect(await screen.findByText('acme/shop has no branch staging or develop.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request promotion' })).toBeInTheDocument();
  });
});
