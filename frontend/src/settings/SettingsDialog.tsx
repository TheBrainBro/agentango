import { Bell, Compass, Moon, Sun, X } from 'lucide-react';

import type { Theme } from '../theme';
import { BrainBroSection } from './BrainBroSection';
import type { BrainBroApi } from './useBrainBroSettings';

type SettingsDialogProps = {
  api: BrainBroApi;
  theme: Theme;
  sound: boolean;
  onThemeChange: (theme: Theme) => void;
  onSoundChange: (enabled: boolean) => void;
  onStartTour: () => void;
  onClose: () => void;
};

export function SettingsDialog({ api, theme, sound, onThemeChange, onSoundChange, onStartTour, onClose }: SettingsDialogProps) {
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
          <section className="settings-section settings-row">
            <span className="settings-icon"><Bell size={17} /></span>
            <label htmlFor="notification-sounds">
              <strong>Notification sounds</strong>
              <small>Play a sound when an agent needs your approval, is blocked or stops with an error. Agentango must be open.</small>
            </label>
            <button id="notification-sounds" type="button" role="switch" aria-checked={sound} className={`switch ${sound ? 'on' : ''}`} onClick={() => onSoundChange(!sound)}><span /></button>
          </section>
          <section className="settings-section settings-row">
            <span className="settings-icon"><Compass size={17} /></span>
            <span className="settings-text">
              <strong>Interface tour</strong>
              <small>A short walk through the canvas, the views and the controls.</small>
            </span>
            <button type="button" className="settings-action" onClick={onStartTour}>Show the tour</button>
          </section>
          <BrainBroSection api={api} />
        </div>
      </section>
    </div>
  );
}
