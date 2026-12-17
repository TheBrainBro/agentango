import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InboxItem } from '../inbox/actions';
import { fixtureAgents } from '../test/fixtures';
import { playAttentionSound } from './sound';
import { useAttentionSound } from './useAttentionSound';

vi.mock('./sound', () => ({ playAttentionSound: vi.fn(), unlockSound: vi.fn() }));

const item = (id: string, kind: InboxItem['kind'] = 'approval'): InboxItem => ({ id, kind, title: '', summary: '', age: '', agent: fixtureAgents[0] });

function setup(initial: { items: InboxItem[]; enabled?: boolean; loaded?: boolean }) {
  return renderHook(({ items, enabled = true, loaded = true }: typeof initial) => useAttentionSound(items, { enabled, loaded }), { initialProps: initial });
}

describe('Attention sound', () => {
  beforeEach(() => vi.mocked(playAttentionSound).mockClear());

  it('sounds once for each new approval, question, error, blocker or handoff', () => {
    const { rerender } = setup({ items: [item('old')] });
    expect(playAttentionSound).not.toHaveBeenCalled();

    rerender({ items: [item('old'), item('new')] });
    rerender({ items: [item('old'), item('new')] });
    expect(playAttentionSound).toHaveBeenCalledTimes(1);

    rerender({ items: [item('failed', 'error')] });
    expect(playAttentionSound).toHaveBeenCalledTimes(2);

    rerender({ items: [item('asked', 'question')] });
    expect(playAttentionSound).toHaveBeenCalledTimes(3);

    rerender({ items: [item('stuck', 'blocker')] });
    rerender({ items: [item('handoff', 'handoff')] });
    expect(playAttentionSound).toHaveBeenCalledTimes(5);
  });

  it('stays silent for what was pending when the app loaded', () => {
    const { rerender } = setup({ items: [], loaded: false });
    rerender({ items: [item('old')], loaded: true });
    expect(playAttentionSound).not.toHaveBeenCalled();
  });

  it('stays silent when it is off, also for those items once it is on', () => {
    const { rerender } = setup({ items: [], enabled: false });
    rerender({ items: [item('new')], enabled: false });
    rerender({ items: [item('new')], enabled: true });
    expect(playAttentionSound).not.toHaveBeenCalled();
  });

  it('stays silent for work ready for review', () => {
    const { rerender } = setup({ items: [] });
    rerender({ items: [item('review', 'review')] });
    expect(playAttentionSound).not.toHaveBeenCalled();
  });
});
