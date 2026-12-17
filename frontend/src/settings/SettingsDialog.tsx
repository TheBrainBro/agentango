import { Compass, Moon, Sun, X } from 'lucide-react';

import type { NotificationPreferences } from '../notifications/preferences';
import type { Theme } from '../theme';
import { BrainBroSection } from './BrainBroSection';
import { NotificationsSection } from './NotificationsSection';
import type { BrainBroApi } from './useBrainBroSettings';

type SettingsDialogProps = {
  api: BrainBroApi;
  theme: Theme;
  notifications: NotificationPreferences;
  onThemeChange: (theme: Theme) => void;
  onNotificationsChange: (preferences: NotificationPreferences) => void;
  onStartTour: () => void;
  onClose: () => void;
};

export function SettingsDialog({ api, theme, notifications, onThemeChange, onNotificationsChange, onStartTour, onClose }: SettingsDialogProps) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="settings-title">Settings</strong>
          </span>
          <button type="button" aria-label="Close settings" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="body settings-body">
          <section className="settings-section">
            <div>
              <strong>Appearance</strong>
            </div>
            <div className="theme-options" role="group" aria-label="Appearance">
              <button type="button" className={theme === 'dark' ? 'active' : ''} aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}><Moon size={16} /> Dark</button>
              <button type="button" className={theme === 'light' ? 'active' : ''} aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}><Sun size={16} /> Light</button>
            </div>
          </section>
          <NotificationsSection preferences={notifications} onChange={onNotificationsChange} />
          <BrainBroSection api={api} />
          <section className="settings-section settings-row">
            <span className="settings-icon"><Compass size={17} /></span>
            <span className="settings-text">
              <strong>Guided tour</strong>
              <small>See what each part of Agentango is for.</small>
            </span>
            <button type="button" className="settings-action" onClick={onStartTour}>Start tour</button>
          </section>
        </div>
      </section>
    </div>
  );
}
