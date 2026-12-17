import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { REFRESH_MILLISECONDS } from './ChangesTab';
import type { PromotionsApi } from './PromotionsPanel';
import { PromotionsTab } from './PromotionsTab';

function fakeApi(): PromotionsApi {
  return {
    agentPromotions: vi.fn(async () => ({ repositoryId: null, repository: null, transitions: [], problem: { code: 'no_environments', message: 'This project has no environments yet.' }, checkedAt: '2026-12-17T10:00:00Z' })),
    requestPromotion: vi.fn(),
    decidePromotion: vi.fn(),
    openPromotion: vi.fn(),
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('Promotions tab', () => {
  it('asks GitHub again on its own and when the user wants', async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    render(<PromotionsTab api={api} projectId="project-1" agentId="agent-1" promotions={[]} onPromotionChange={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('tabpanel', { name: 'Promotions' })).toHaveTextContent('This project has no environments yet.');
    expect(api.agentPromotions).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(REFRESH_MILLISECONDS); await Promise.resolve(); });
    expect(api.agentPromotions).toHaveBeenCalledTimes(2);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh from GitHub' }));
    expect(api.agentPromotions).toHaveBeenCalledTimes(3);
  });
});
