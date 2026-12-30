import type { InboxItem } from '../inbox/actions';
import { loadStoredValue } from '../storage';

export const PREFERENCES_KEY = 'agentango.notifications';
/** Where earlier versions kept the only sound switch. */
const LEGACY_SOUND_KEY = 'agentango.sound';

export type AlertGroup = 'decisions' | 'blockers' | 'handoffs' | 'errors';
export type Tone = 'chime' | 'bell' | 'pop' | 'pulse' | 'tango';

export type NotificationPreferences = {
  sound: boolean;
  desktop: boolean;
  /** Agentango Island, the floating view of the agents in the desktop app. */
  island: boolean;
  tone: Tone;
  events: Record<AlertGroup, boolean>;
  /** Do not disturb: off, until a time in milliseconds, or until the user turns it off. */
  quiet: { until: number | null } | null;
};

export const alertGroups: { id: AlertGroup; label: string; description: string }[] = [
  { id: 'decisions', label: 'Approvals and questions', description: 'An agent waits for your answer.' },
  { id: 'blockers', label: 'Blockers', description: 'An agent cannot go on.' },
  { id: 'handoffs', label: 'Handoffs', description: 'An agent wants to send its work to another one.' },
  { id: 'errors', label: 'Errors', description: 'An agent stops with an error.' },
];

export const tones: { id: Tone; label: string }[] = [
  { id: 'chime', label: 'Chime' },
  { id: 'bell', label: 'Bell' },
  { id: 'pop', label: 'Pop' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'tango', label: 'Tango' },
];

/** Work ready for review is not here: it never alerts. */
const groupOf: Partial<Record<InboxItem['kind'], AlertGroup>> = {
  approval: 'decisions',
  question: 'decisions',
  blocker: 'blockers',
  handoff: 'handoffs',
  error: 'errors',
};

export const defaultPreferences: NotificationPreferences = {
  sound: false,
  desktop: true,
  island: false,
  tone: 'chime',
  events: { decisions: true, blockers: true, handoffs: true, errors: true },
  quiet: null,
};

export function isQuiet(preferences: NotificationPreferences, now = Date.now()): boolean {
  const { quiet } = preferences;
  return quiet !== null && (quiet.until === null || quiet.until > now);
}

/** Whether an item of this kind may sound or show a notification now. */
export function alerts(kind: InboxItem['kind'], preferences: NotificationPreferences, now = Date.now()): boolean {
  const group = groupOf[kind];
  return group !== undefined && preferences.events[group] && !isQuiet(preferences, now);
}

export function loadPreferences(now = Date.now()): NotificationPreferences {
  const stored = loadStoredValue<unknown>(PREFERENCES_KEY, null);
  if (stored === null) return { ...defaultPreferences, sound: loadStoredValue<unknown>(LEGACY_SOUND_KEY, false) === true };
  return normalize(stored, now);
}

export function savePreferences(preferences: NotificationPreferences): void {
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  localStorage.removeItem(LEGACY_SOUND_KEY);
}

/** What is stored may come from another version, or be edited by hand. An expired do not disturb is dropped. */
function normalize(value: unknown, now: number): NotificationPreferences {
  if (!isRecord(value)) return defaultPreferences;
  const events = isRecord(value.events) ? value.events : {};
  const quiet = isRecord(value.quiet) && (value.quiet.until === null || typeof value.quiet.until === 'number') ? { until: value.quiet.until as number | null } : null;
  const preferences: NotificationPreferences = {
    sound: typeof value.sound === 'boolean' ? value.sound : defaultPreferences.sound,
    desktop: typeof value.desktop === 'boolean' ? value.desktop : defaultPreferences.desktop,
    island: typeof value.island === 'boolean' ? value.island : defaultPreferences.island,
    tone: tones.some((tone) => tone.id === value.tone) ? (value.tone as Tone) : defaultPreferences.tone,
    events: Object.fromEntries(
      alertGroups.map(({ id }) => [id, typeof events[id] === 'boolean' ? events[id] : defaultPreferences.events[id]]),
    ) as Record<AlertGroup, boolean>,
    quiet,
  };
  return isQuiet(preferences, now) ? preferences : { ...preferences, quiet: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
