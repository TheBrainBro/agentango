import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InboxItem } from '../inbox/actions';
import { fixtureAgents } from '../test/fixtures';
import { askForNotifications, inDesktopApp, notifyDesktop } from './desktop';
import { defaultPreferences, type NotificationPreferences } from './preferences';
import { useDesktopNotifications } from './useDesktopNotifications';

vi.mock('./desktop', () => ({
  askForNotifications: vi.fn(() => Promise.resolve(true)),
  inDesktopApp: vi.fn(() => true),
  notifyDesktop: vi.fn(() => Promise.resolve()),
}));

const item = (id: string, kind: InboxItem['kind'] = 'approval', summary = 'Run npm test'): InboxItem => ({
  id, kind, title: `Dev wants ${id}`, summary, age: '', agent: fixtureAgents[0],
});

function setup(initial: { items: InboxItem[]; loaded?: boolean; preferences?: NotificationPreferences }) {
  return renderHook(
    ({ items, loaded = true, preferences = defaultPreferences }: typeof initial) => useDesktopNotifications(items, { preferences, loaded }),
    { initialProps: initial },
  );
}

describe('Desktop notifications', () => {
  let focused: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.mocked(notifyDesktop).mockClear();
    vi.mocked(askForNotifications).mockClear();
    vi.mocked(inDesktopApp).mockReturnValue(true);
    focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  });
  afterEach(() => focused.mockRestore());

  it('shows each new decision, blocker or error once, with what it is about', () => {
    const { rerender } = setup({ items: [item('old')] });
    rerender({ items: [item('old'), item('new')] });
    rerender({ items: [item('old'), item('new')] });
    rerender({ items: [item('old'), item('new'), item('failed', 'error', '')] });

    expect(notifyDesktop).toHaveBeenCalledTimes(2);
    expect(notifyDesktop).toHaveBeenNthCalledWith(1, 'Dev wants new', 'Run npm test');
    expect(notifyDesktop).toHaveBeenNthCalledWith(2, 'Dev wants failed', fixtureAgents[0].data.name);
  });

  it('stays quiet for what was pending when the app loaded and for work ready for review', () => {
    const { rerender } = setup({ items: [], loaded: false });
    rerender({ items: [item('old')], loaded: true });
    rerender({ items: [item('old'), item('review', 'review')] });

    expect(notifyDesktop).not.toHaveBeenCalled();
  });

  it('stays quiet while the window is in front', () => {
    focused.mockReturnValue(true);
    const { rerender } = setup({ items: [] });
    rerender({ items: [item('new')] });

    expect(notifyDesktop).not.toHaveBeenCalled();
  });

  it('joins many at once into one notification', () => {
    const { rerender } = setup({ items: [] });
    rerender({ items: ['a', 'b', 'c', 'd'].map((id) => item(id)) });

    expect(notifyDesktop).toHaveBeenCalledTimes(1);
    expect(notifyDesktop).toHaveBeenCalledWith('4 agents need you', 'Open Inbox in Agentango.');
  });

  it('shortens a long text', () => {
    const { rerender } = setup({ items: [] });
    rerender({ items: [item('long', 'question', 'x'.repeat(400))] });

    const body = vi.mocked(notifyDesktop).mock.calls[0][1];
    expect(body).toHaveLength(180);
    expect(body.endsWith('…')).toBe(true);
  });

  it('asks macOS for permission when the app opens', () => {
    setup({ items: [], loaded: false });

    expect(askForNotifications).toHaveBeenCalledTimes(1);
  });

  it('does nothing in the browser', () => {
    vi.mocked(inDesktopApp).mockReturnValue(false);
    const { rerender } = setup({ items: [] });
    rerender({ items: [item('new')] });

    expect(notifyDesktop).not.toHaveBeenCalled();
    expect(askForNotifications).not.toHaveBeenCalled();
  });

  it('shows nothing when desktop notifications are off, and does not ask macOS', () => {
    const preferences = { ...defaultPreferences, desktop: false };
    const { rerender } = setup({ items: [], preferences });
    rerender({ items: [item('new')], preferences });

    expect(notifyDesktop).not.toHaveBeenCalled();
    expect(askForNotifications).not.toHaveBeenCalled();
  });

  it('shows only the kinds turned on', () => {
    const preferences = { ...defaultPreferences, events: { ...defaultPreferences.events, handoffs: false } };
    const { rerender } = setup({ items: [], preferences });
    rerender({ items: [item('handoff', 'handoff'), item('stuck', 'blocker')], preferences });

    expect(notifyDesktop).toHaveBeenCalledTimes(1);
    expect(notifyDesktop).toHaveBeenCalledWith('Dev wants stuck', 'Run npm test');
  });

  it('shows nothing during do not disturb, also once it ends', () => {
    const quiet = { ...defaultPreferences, quiet: { until: Date.now() + 60_000 } };
    const { rerender } = setup({ items: [], preferences: quiet });
    rerender({ items: [item('new')], preferences: quiet });
    rerender({ items: [item('new')], preferences: defaultPreferences });

    expect(notifyDesktop).not.toHaveBeenCalled();
  });
});
