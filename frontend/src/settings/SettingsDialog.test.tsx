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
  it('starts the interface tour again', async () => {
    const onStartTour = vi.fn();
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onStartTour={onStartTour} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start tour' }));
    expect(onStartTour).toHaveBeenCalledOnce();
    await screen.findByLabelText('Appearance');
  });
});
