import { Bell, BellOff, Play } from 'lucide-react';
import { useEffect } from 'react';

import { inDesktopApp } from '../notifications/desktop';
import { alertGroups, isQuiet, tones, type AlertGroup, type NotificationPreferences, type Tone } from '../notifications/preferences';
import { playAttentionSound, unlockSound } from '../notifications/sound';

const HOUR = 60 * 60 * 1000;

const quietChoices: { label: string; duration: number | null }[] = [
  { label: '1 hour', duration: HOUR },
  { label: '8 hours', duration: 8 * HOUR },
  { label: 'Until I turn it off', duration: null },
];

type NotificationsSectionProps = {
  preferences: NotificationPreferences;
  onChange: (preferences: NotificationPreferences) => void;
};

export function NotificationsSection({ preferences, onChange }: NotificationsSectionProps) {
  const quiet = isQuiet(preferences);
  const until = preferences.quiet?.until ?? null;

  // Ends do not disturb on screen when its time is up while Settings is open.
  useEffect(() => {
    if (until === null) return;
    const timer = window.setTimeout(() => onChange({ ...preferences, quiet: null }), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [onChange, preferences, until]);

  const preview = (tone: Tone) => {
    unlockSound();
    playAttentionSound(tone);
  };

  const changeSound = (sound: boolean) => {
    onChange({ ...preferences, sound });
    if (sound) preview(preferences.tone);
  };

  const changeTone = (tone: Tone) => {
    onChange({ ...preferences, tone });
    preview(tone);
  };

  const changeEvent = (group: AlertGroup, enabled: boolean) => onChange({ ...preferences, events: { ...preferences.events, [group]: enabled } });

  return (
    <section className="settings-section notification-settings">
      <div className="settings-row">
        <span className="settings-icon">{quiet ? <BellOff size={17} /> : <Bell size={17} />}</span>
        <label htmlFor="notification-sounds">
          <strong>Notification sounds</strong>
          <small>Play a sound when an agent needs you. Agentango must be open.</small>
        </label>
        <Switch id="notification-sounds" checked={preferences.sound} onChange={changeSound} />
      </div>
      <div className="notification-tone">
        <label htmlFor="notification-tone">Sound</label>
        <select id="notification-tone" value={preferences.tone} onChange={(event) => changeTone(event.target.value as Tone)}>
          {tones.map((tone) => <option key={tone.id} value={tone.id}>{tone.label}</option>)}
        </select>
        <button type="button" className="settings-action" aria-label="Play sound" onClick={() => preview(preferences.tone)}><Play size={15} /> Play</button>
      </div>
      {inDesktopApp() && (
        <div className="settings-row">
          <label htmlFor="desktop-notifications">
            <strong>Desktop notifications</strong>
            <small>Show a notification of macOS when the window is not in front.</small>
          </label>
          <Switch id="desktop-notifications" checked={preferences.desktop} onChange={(desktop) => onChange({ ...preferences, desktop })} />
        </div>
      )}
      <fieldset className="notification-events">
        <legend>Alert me about</legend>
        {alertGroups.map((group) => (
          <div key={group.id} className="settings-row">
            <label htmlFor={`notify-${group.id}`}>
              <strong>{group.label}</strong>
              <small>{group.description}</small>
            </label>
            <Switch id={`notify-${group.id}`} checked={preferences.events[group.id]} onChange={(enabled) => changeEvent(group.id, enabled)} />
          </div>
        ))}
      </fieldset>
      <div className="notification-quiet">
        <span className="settings-text">
          <strong>Do not disturb</strong>
          <small>{quiet ? quietStatus(until) : 'Silence sounds and notifications for a while. Inbox still fills up.'}</small>
        </span>
        {quiet ? (
          <button type="button" className="settings-action" onClick={() => onChange({ ...preferences, quiet: null })}>Turn off</button>
        ) : (
          <div className="quiet-options" role="group" aria-label="Do not disturb">
            {quietChoices.map((choice) => (
              <button key={choice.label} type="button" className="settings-action" onClick={() => onChange({ ...preferences, quiet: { until: choice.duration === null ? null : Date.now() + choice.duration } })}>
                {choice.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Switch({ id, checked, onChange }: { id: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <button id={id} type="button" role="switch" aria-checked={checked} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
}

function quietStatus(until: number | null): string {
  if (until === null) return 'On until you turn it off.';
  const end = new Date(until);
  const today = end.toDateString() === new Date().toDateString();
  const time = end.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `On until ${today ? time : `${end.toLocaleDateString([], { weekday: 'short' })} ${time}`}.`;
}
