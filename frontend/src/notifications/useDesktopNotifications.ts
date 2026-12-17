import { useEffect, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { askForNotifications, inDesktopApp, notifyDesktop } from './desktop';
import { alerts, type NotificationPreferences } from './preferences';

/** More at once become a single notification. */
const SEPARATE = 3;
const BODY_LENGTH = 180;

/** In the desktop app, a notification of macOS for each decision, blocker or error that enters Inbox
 * while the window is not in front. The same items as the sound, which a hidden window cannot play. */
export function useDesktopNotifications(items: InboxItem[], { preferences, loaded }: { preferences: NotificationPreferences; loaded: boolean }): void {
  const known = useRef<Set<string> | null>(null);
  const enabled = preferences.desktop;

  // When the app opens, not when the first agent needs something and the user is elsewhere.
  useEffect(() => {
    if (enabled && inDesktopApp()) void askForNotifications();
  }, [enabled]);

  useEffect(() => {
    if (!loaded || !inDesktopApp()) return;
    const previous = known.current;
    known.current = new Set([...(previous ?? []), ...items.map((item) => item.id)]);
    if (!enabled || !previous || document.hasFocus()) return;
    const now = Date.now();
    const added = items.filter((item) => !previous.has(item.id) && alerts(item.kind, preferences, now));
    if (added.length > SEPARATE) {
      void notifyDesktop(`${added.length} agents need you`, 'Open Inbox in Agentango.');
      return;
    }
    for (const item of added) void notifyDesktop(item.title, bodyOf(item));
  }, [enabled, items, loaded, preferences]);
}

function bodyOf(item: InboxItem): string {
  const text = item.summary.trim() || item.agent.data.name;
  return text.length > BODY_LENGTH ? `${text.slice(0, BODY_LENGTH - 1)}…` : text;
}
