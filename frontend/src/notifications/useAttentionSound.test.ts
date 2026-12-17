import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InboxItem } from '../inbox/actions';
import { fixtureAgents } from '../test/fixtures';
import { defaultPreferences, type NotificationPreferences } from './preferences';
import { playAttentionSound } from './sound';
import { useAttentionSound } from './useAttentionSound';

vi.mock('./sound', () => ({ playAttentionSound: vi.fn(), unlockSound: vi.fn() }));

const item = (id: string, kind: InboxItem['kind'] = 'approval'): InboxItem => ({ id, kind, title: '', summary: '', age: '', agent: fixtureAgents[0] });

const on: NotificationPreferences = { ...defaultPreferences, sound: true };

function setup(initial: { items: InboxItem[]; enabled?: boolean; loaded?: boolean; preferences?: NotificationPreferences }) {
  return renderHook(
    ({ items, enabled = true, loaded = true, preferences = on }: typeof initial) => useAttentionSound(items, { preferences: { ...preferences, sound: enabled }, loaded }),
    { initialProps: initial },
  );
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

  it('plays the chosen sound', () => {
    const preferences = { ...on, tone: 'bell' as const };
    const { rerender } = setup({ items: [], preferences });
    rerender({ items: [item('new')], preferences });
    expect(playAttentionSound).toHaveBeenCalledWith('bell');
  });

  it('stays silent for the kinds turned off, and sounds for the others', () => {
    const preferences = { ...on, events: { ...on.events, decisions: false } };
    const { rerender } = setup({ items: [], preferences });
    rerender({ items: [item('approval'), item('asked', 'question')], preferences });
    expect(playAttentionSound).not.toHaveBeenCalled();

    rerender({ items: [item('approval'), item('asked', 'question'), item('failed', 'error')], preferences });
    expect(playAttentionSound).toHaveBeenCalledTimes(1);
  });

  it('stays silent during do not disturb, also for those items once it ends', () => {
    const quiet = { ...on, quiet: { until: null } };
    const { rerender } = setup({ items: [], preferences: quiet });
    rerender({ items: [item('new')], preferences: quiet });
    rerender({ items: [item('new')], preferences: on });
    expect(playAttentionSound).not.toHaveBeenCalled();

    rerender({ items: [item('new'), item('later')], preferences: on });
    expect(playAttentionSound).toHaveBeenCalledTimes(1);
  });

  it('sounds again once do not disturb is over', () => {
    const expired = { ...on, quiet: { until: Date.now() - 1000 } };
    const { rerender } = setup({ items: [], preferences: expired });
    rerender({ items: [item('new')], preferences: expired });
    expect(playAttentionSound).toHaveBeenCalledTimes(1);
  });
});
