import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { defaultPreferences } from '../notifications/preferences';
import { SettingsDialog } from './SettingsDialog';
import type { BrainBroApi } from './useBrainBroSettings';

const api = {
  brainbro: vi.fn().mockResolvedValue({ connected: false, url: '', auth: null, hasToken: false, signedOut: false, updatedAt: null }),
  saveBrainbro: vi.fn(),
  deleteBrainbro: vi.fn(),
  checkBrainbro: vi.fn(),
  signInBrainbro: vi.fn(),
} satisfies BrainBroApi;

describe('settings', () => {
  it('starts the interface tour again', () => {
    const onStartTour = vi.fn();
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onStartTour={onStartTour} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start tour' }));
    expect(onStartTour).toHaveBeenCalledOnce();
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeTruthy();
  });

  it('groups the settings in pages, and opens the one asked for', () => {
    render(<SettingsDialog api={api} page="notifications" theme="dark" notifications={defaultPreferences} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onStartTour={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Notifications' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('button', { name: 'Start tour' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'BrainBro memory' }));
    expect(screen.getByRole('heading', { name: 'BrainBro memory' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Notification sounds' })).toBeNull();
  });
});
