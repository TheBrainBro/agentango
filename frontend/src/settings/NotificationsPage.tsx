import { Play } from 'lucide-react';
import { useEffect } from 'react';

import { inDesktopApp } from '../notifications/desktop';
import { alertGroups, isQuiet, tones, type AlertGroup, type NotificationPreferences, type Tone } from '../notifications/preferences';
import { playAttentionSound, unlockSound } from '../notifications/sound';
import { SettingRow, SettingsGroup, Switch } from './controls';

const HOUR = 60 * 60 * 1000;

const quietChoices: { label: string; duration: number | null }[] = [
  { label: '1 hour', duration: HOUR },
  { label: '8 hours', duration: 8 * HOUR },
  { label: 'Until I turn it off', duration: null },
];

type NotificationsPageProps = {
  preferences: NotificationPreferences;
  onChange: (preferences: NotificationPreferences) => void;
};

export function NotificationsPage({ preferences, onChange }: NotificationsPageProps) {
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
    <>
      <SettingsGroup>
        <SettingRow label="Sounds" description="Play a sound when an agent needs you, while Agentango is open." htmlFor="notification-sounds">
          <Switch id="notification-sounds" checked={preferences.sound} onChange={changeSound} />
        </SettingRow>
        <SettingRow label="Tone" htmlFor="notification-tone">
          <select id="notification-tone" className="settings-select" value={preferences.tone} onChange={(event) => changeTone(event.target.value as Tone)}>
            {tones.map((tone) => <option key={tone.id} value={tone.id}>{tone.label}</option>)}
          </select>
          <button type="button" className="icon-button settings-play" aria-label="Play sound" title="Play sound" onClick={() => preview(preferences.tone)}><Play size={15} /></button>
        </SettingRow>
        {inDesktopApp() && (
          <SettingRow label="Desktop notifications" description="Show a notification of macOS when the window is not in front." htmlFor="desktop-notifications">
            <Switch id="desktop-notifications" checked={preferences.desktop} onChange={(desktop) => onChange({ ...preferences, desktop })} />
          </SettingRow>
        )}
        {inDesktopApp() && (
          <SettingRow label="Show Agentango Island" description="A small view of the agents at the top of the screen, over other apps." htmlFor="agentango-island">
            <Switch id="agentango-island" checked={preferences.island} onChange={(island) => onChange({ ...preferences, island })} />
          </SettingRow>
        )}
      </SettingsGroup>

      <SettingsGroup title="Alert me about" description="Work ready for review never alerts.">
        {alertGroups.map((group) => (
          <SettingRow key={group.id} label={group.label} description={group.description} htmlFor={`notify-${group.id}`}>
            <Switch id={`notify-${group.id}`} checked={preferences.events[group.id]} onChange={(enabled) => changeEvent(group.id, enabled)} />
          </SettingRow>
        ))}
      </SettingsGroup>

      <SettingsGroup title="Do not disturb" description="Silence sounds and notifications for a while. Inbox still fills up.">
        {quiet ? (
          <SettingRow label={quietStatus(until)}>
            <button type="button" className="settings-action" onClick={() => onChange({ ...preferences, quiet: null })}>Turn off</button>
          </SettingRow>
        ) : (
          <div className="settings-choices" role="group" aria-label="Do not disturb">
            {quietChoices.map((choice) => (
              <button key={choice.label} type="button" onClick={() => onChange({ ...preferences, quiet: { until: choice.duration === null ? null : Date.now() + choice.duration } })}>
                {choice.label}
              </button>
            ))}
          </div>
        )}
      </SettingsGroup>
    </>
  );
}

function quietStatus(until: number | null): string {
  if (until === null) return 'On until you turn it off';
  const end = new Date(until);
  const today = end.toDateString() === new Date().toDateString();
  const time = end.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `On until ${today ? time : `${end.toLocaleDateString([], { weekday: 'short' })} ${time}`}`;
}
