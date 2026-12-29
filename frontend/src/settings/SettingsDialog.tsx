import { Bell, Moon, SlidersHorizontal, Sun, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { ProviderLogo } from '../agents/ProviderLogo';
import type { ApprovalMode } from '../api/contracts';
import type { NotificationPreferences } from '../notifications/preferences';
import { approvalOptions } from '../preferences/preferences';
import type { Theme } from '../theme';
import { BrainBroLogo } from './BrainBroLogo';
import { BrainBroPage } from './BrainBroPage';
import { GitHubLogo } from './GitHubLogo';
import { GitHubPage, ProviderPage, type IntegrationsApi } from './IntegrationPages';
import { SettingRow, SettingsGroup } from './controls';
import { NotificationsPage } from './NotificationsPage';
import type { BrainBroApi } from './useBrainBroSettings';

export type SettingsPage = 'general' | 'notifications' | 'github' | 'claude-code' | 'codex' | 'brainbro';

type SettingsDialogProps = {
  api: BrainBroApi & IntegrationsApi;
  page?: SettingsPage;
  theme: Theme;
  notifications: NotificationPreferences;
  /** The approvals that new agents start with. */
  defaultApprovals: ApprovalMode;
  onThemeChange: (theme: Theme) => void;
  onNotificationsChange: (preferences: NotificationPreferences) => void;
  onDefaultApprovalsChange: (mode: ApprovalMode) => void;
  onClose: () => void;
};

const groups: { label: string; pages: { id: SettingsPage; label: string; icon: ReactNode }[] }[] = [
  {
    label: 'App',
    pages: [
      { id: 'general', label: 'General', icon: <SlidersHorizontal size={16} aria-hidden="true" /> },
      { id: 'notifications', label: 'Notifications', icon: <Bell size={16} aria-hidden="true" /> },
    ],
  },
  {
    label: 'Integrations',
    pages: [
      { id: 'github', label: 'GitHub', icon: <GitHubLogo /> },
      { id: 'claude-code', label: 'Claude Code', icon: <ProviderLogo provider="Claude Code" /> },
      { id: 'codex', label: 'Codex', icon: <ProviderLogo provider="Codex" /> },
      { id: 'brainbro', label: 'BrainBro', icon: <BrainBroLogo /> },
    ],
  },
];

/** A list of pages on the side, grouped, and the open page next to it. */
export function SettingsDialog({ api, page: initialPage = 'general', theme, notifications, defaultApprovals, onThemeChange, onNotificationsChange, onDefaultApprovalsChange, onClose }: SettingsDialogProps) {
  const [open, setOpen] = useState<SettingsPage>(initialPage);
  const page = groups.flatMap((group) => group.pages).find((item) => item.id === open)!;

  const content: Record<SettingsPage, ReactNode> = {
    general: (
      <>
        <SettingsGroup title="Appearance">
          <div className="settings-choices" role="group" aria-label="Appearance">
            <button type="button" className={theme === 'dark' ? 'active' : ''} aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}><Moon size={16} /> Dark</button>
            <button type="button" className={theme === 'light' ? 'active' : ''} aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}><Sun size={16} /> Light</button>
          </div>
        </SettingsGroup>
        <SettingsGroup title="New agents">
          <SettingRow label="Approvals" description={`${approvalOptions.find((option) => option.value === defaultApprovals)?.description}. The agents that you have do not change.`} htmlFor="default-approvals">
            <select id="default-approvals" className="settings-select" value={defaultApprovals} onChange={(event) => onDefaultApprovalsChange(event.target.value as ApprovalMode)}>
              {approvalOptions.map((option) => <option key={option.value} value={option.value}>{option.name}</option>)}
            </select>
          </SettingRow>
        </SettingsGroup>
      </>
    ),
    notifications: <NotificationsPage preferences={notifications} onChange={onNotificationsChange} />,
    github: <GitHubPage api={api} />,
    'claude-code': <ProviderPage api={api} providerId="claude-code" name="Claude Code" />,
    codex: <ProviderPage api={api} providerId="codex" name="Codex" />,
    brainbro: <BrainBroPage api={api} />,
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <strong id="settings-title">Settings</strong>
          <button type="button" aria-label="Close settings" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Settings pages">
            {groups.map((group) => (
              <div key={group.label} className="settings-nav-group">
                <span>{group.label}</span>
                {group.pages.map(({ id, label, icon }) => (
                  <button key={id} type="button" aria-current={id === open ? 'page' : undefined} onClick={() => setOpen(id)}>
                    {icon} {label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <section className="settings-page" aria-labelledby="settings-page-title">
            <h3 id="settings-page-title">{page.label}</h3>
            {content[open]}
          </section>
        </div>
      </section>
    </div>
  );
}
