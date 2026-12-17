import { Bell, Brain, Moon, SlidersHorizontal, Sun, X, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { NotificationPreferences } from '../notifications/preferences';
import type { Theme } from '../theme';
import { BrainBroPage } from './BrainBroPage';
import { SettingRow, SettingsGroup } from './controls';
import { NotificationsPage } from './NotificationsPage';
import type { BrainBroApi } from './useBrainBroSettings';

export type SettingsPage = 'general' | 'notifications' | 'brainbro';

type SettingsDialogProps = {
  api: BrainBroApi;
  page?: SettingsPage;
  theme: Theme;
  notifications: NotificationPreferences;
  onThemeChange: (theme: Theme) => void;
  onNotificationsChange: (preferences: NotificationPreferences) => void;
  onStartTour: () => void;
  onClose: () => void;
};

const groups: { label: string; pages: { id: SettingsPage; label: string; icon: LucideIcon }[] }[] = [
  {
    label: 'App',
    pages: [
      { id: 'general', label: 'General', icon: SlidersHorizontal },
      { id: 'notifications', label: 'Notifications', icon: Bell },
    ],
  },
  { label: 'Integrations', pages: [{ id: 'brainbro', label: 'BrainBro memory', icon: Brain }] },
];

/** A list of pages on the side, grouped, and the open page next to it. */
export function SettingsDialog({ api, page: initialPage = 'general', theme, notifications, onThemeChange, onNotificationsChange, onStartTour, onClose }: SettingsDialogProps) {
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
        <SettingsGroup title="Help">
          <SettingRow label="Guided tour" description="See what each part of Agentango is for.">
            <button type="button" className="settings-action" onClick={onStartTour}>Start tour</button>
          </SettingRow>
        </SettingsGroup>
      </>
    ),
    notifications: <NotificationsPage preferences={notifications} onChange={onNotificationsChange} />,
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
                {group.pages.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" aria-current={id === open ? 'page' : undefined} onClick={() => setOpen(id)}>
                    <Icon size={16} aria-hidden="true" /> {label}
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
