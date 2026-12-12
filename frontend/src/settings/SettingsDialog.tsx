import { Bell, Moon, Sun, X } from 'lucide-react';

import type { Theme } from '../theme';

type SettingsDialogProps = {
  theme: Theme;
  sound: boolean;
  onThemeChange: (theme: Theme) => void;
  onSoundChange: (enabled: boolean) => void;
  onClose: () => void;
};

export function SettingsDialog({ theme, sound, onThemeChange, onSoundChange, onClose }: SettingsDialogProps) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <section className="dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="settings-title">Settings</strong>
            <small>Personalize your Agentango experience.</small>
          </span>
          <button type="button" aria-label="Close settings" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="body settings-body">
          <section className="settings-section">
            <div>
              <strong>Appearance</strong>
              <small>Choose how Agentango looks on this device.</small>
            </div>
            <div className="theme-options" role="group" aria-label="Appearance">
              <button type="button" className={theme === 'dark' ? 'active' : ''} aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}><Moon size={16} /> Dark</button>
              <button type="button" className={theme === 'light' ? 'active' : ''} aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}><Sun size={16} /> Light</button>
            </div>
          </section>
          <section className="settings-section settings-row">
            <span className="settings-icon"><Bell size={17} /></span>
            <label htmlFor="notification-sounds">
              <strong>Notification sounds</strong>
              <small>Play a sound for important agent events.</small>
            </label>
            <button id="notification-sounds" type="button" role="switch" aria-checked={sound} className={`switch ${sound ? 'on' : ''}`} onClick={() => onSoundChange(!sound)}><span /></button>
          </section>
        </div>
      </section>
    </div>
  );
}
