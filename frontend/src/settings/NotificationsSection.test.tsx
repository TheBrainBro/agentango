import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { inDesktopApp } from '../notifications/desktop';
import { defaultPreferences, type NotificationPreferences } from '../notifications/preferences';
import { playAttentionSound } from '../notifications/sound';
import { NotificationsSection } from './NotificationsSection';

vi.mock('../notifications/sound', () => ({ playAttentionSound: vi.fn(), unlockSound: vi.fn() }));
vi.mock('../notifications/desktop', () => ({ inDesktopApp: vi.fn(() => false) }));

const NOW = Date.parse('2026-12-17T10:00:00Z');

function setup(preferences: NotificationPreferences = defaultPreferences) {
  const onChange = vi.fn();
  render(<NotificationsSection preferences={preferences} onChange={onChange} />);
  return onChange;
}

describe('Notification settings', () => {
  beforeEach(() => {
    vi.mocked(playAttentionSound).mockClear();
    vi.mocked(inDesktopApp).mockReturnValue(false);
  });
  afterEach(() => vi.useRealTimers());

  it('turns sounds on and plays the chosen one', () => {
    const onChange = setup({ ...defaultPreferences, tone: 'pop' });
    fireEvent.click(screen.getByRole('switch', { name: /Notification sounds/ }));

    expect(onChange).toHaveBeenCalledWith({ ...defaultPreferences, tone: 'pop', sound: true });
    expect(playAttentionSound).toHaveBeenCalledWith('pop');
  });

  it('plays a sound when it is chosen and when asked, even with sounds off', () => {
    const onChange = setup();
    fireEvent.change(screen.getByLabelText('Sound'), { target: { value: 'bell' } });
    expect(onChange).toHaveBeenCalledWith({ ...defaultPreferences, tone: 'bell' });
    expect(playAttentionSound).toHaveBeenLastCalledWith('bell');

    fireEvent.click(screen.getByRole('button', { name: 'Play sound' }));
    expect(playAttentionSound).toHaveBeenLastCalledWith('chime');
  });

  it('turns one kind of alert off', () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole('switch', { name: /Handoffs/ }));

    expect(onChange).toHaveBeenCalledWith({ ...defaultPreferences, events: { ...defaultPreferences.events, handoffs: false } });
  });

  it('starts do not disturb for an hour or until turned off', () => {
    vi.useFakeTimers({ now: NOW });
    const onChange = setup();
    fireEvent.click(screen.getByRole('button', { name: '1 hour' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultPreferences, quiet: { until: NOW + 60 * 60 * 1000 } });

    fireEvent.click(screen.getByRole('button', { name: 'Until I turn it off' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...defaultPreferences, quiet: { until: null } });
  });

  it('shows do not disturb while it is on, and turns it off', () => {
    const onChange = setup({ ...defaultPreferences, quiet: { until: null } });
    expect(screen.getByText('On until you turn it off.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(onChange).toHaveBeenCalledWith(defaultPreferences);
  });

  it('ends do not disturb on screen when its time is up', () => {
    vi.useFakeTimers({ now: NOW });
    const onChange = setup({ ...defaultPreferences, quiet: { until: NOW + 5000 } });
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();

    act(() => vi.advanceTimersByTime(5000));
    expect(onChange).toHaveBeenCalledWith(defaultPreferences);
  });

  it('offers the desktop switch only in the desktop app', () => {
    setup();
    expect(screen.queryByRole('switch', { name: /Desktop notifications/ })).toBeNull();
  });

  it('turns desktop notifications off in the desktop app', () => {
    vi.mocked(inDesktopApp).mockReturnValue(true);
    const onChange = setup();
    fireEvent.click(screen.getByRole('switch', { name: /Desktop notifications/ }));

    expect(onChange).toHaveBeenCalledWith({ ...defaultPreferences, desktop: false });
  });
});
