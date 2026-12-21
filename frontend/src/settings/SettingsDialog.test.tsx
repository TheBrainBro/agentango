import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { defaultPreferences } from '../notifications/preferences';
import { SettingsDialog } from './SettingsDialog';
import type { IntegrationsApi } from './IntegrationPages';
import type { BrainBroApi } from './useBrainBroSettings';

const api = {
  brainbro: vi.fn().mockResolvedValue({ connected: false, url: '', auth: null, hasToken: false, signedOut: false, updatedAt: null }),
  saveBrainbro: vi.fn(),
  deleteBrainbro: vi.fn(),
  checkBrainbro: vi.fn(),
  signInBrainbro: vi.fn(),
  providers: vi.fn().mockResolvedValue([]),
  githubAccount: vi.fn().mockResolvedValue({ login: null, url: null, problem: null }),
} satisfies BrainBroApi & IntegrationsApi;

describe('settings', () => {
  it('opens on the appearance, without the tour, which lives in the app menu', () => {
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} defaultApprovals="ask" onDefaultApprovalsChange={vi.fn()} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole('group', { name: 'Appearance' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start tour' })).toBeNull();
  });

  it('changes the approvals that new agents start with', () => {
    const onDefaultApprovalsChange = vi.fn();
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} defaultApprovals="ask" onDefaultApprovalsChange={onDefaultApprovalsChange} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByLabelText('Approvals')).toHaveValue('ask');
    fireEvent.change(screen.getByLabelText('Approvals'), { target: { value: 'auto_review' } });
    expect(onDefaultApprovalsChange).toHaveBeenCalledWith('auto_review');
  });

  it('groups the settings in pages, and opens the one asked for', () => {
    render(<SettingsDialog api={api} page="notifications" theme="dark" notifications={defaultPreferences} defaultApprovals="ask" onDefaultApprovalsChange={vi.fn()} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Notifications' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('button', { name: 'Start tour' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'BrainBro' }));
    expect(screen.getByRole('heading', { name: 'BrainBro' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Sounds' })).toBeNull();
  });

  it('lists GitHub, Claude Code and Codex with the integrations', () => {
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} defaultApprovals="ask" onDefaultApprovalsChange={vi.fn()} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onClose={vi.fn()} />);
    for (const name of ['GitHub', 'Claude Code', 'Codex', 'BrainBro']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
    expect(screen.getByRole('heading', { name: 'Codex' })).toBeTruthy();
    expect(api.providers).toHaveBeenCalled();
  });

  it('shows the BrainBro logo next to BrainBro', () => {
    render(<SettingsDialog api={api} theme="dark" notifications={defaultPreferences} defaultApprovals="ask" onDefaultApprovalsChange={vi.fn()} onThemeChange={vi.fn()} onNotificationsChange={vi.fn()} onClose={vi.fn()} />);
    const logo = screen.getByRole('button', { name: 'BrainBro' }).querySelector('svg.brainbro-logo');
    expect(logo).not.toBeNull();
    const gradients = [...logo!.querySelectorAll('radialGradient, linearGradient')].map((gradient) => gradient.id);
    expect(new Set(gradients).size).toBe(2);
  });
});
