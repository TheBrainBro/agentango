import { useEffect, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { askForNotifications, inDesktopApp, notifyDesktop } from './desktop';
import { urgentKinds } from './useAttentionSound';

/** More at once become a single notification. */
const SEPARATE = 3;
const BODY_LENGTH = 180;

/** In the desktop app, a notification of macOS for each decision, blocker or error that enters Inbox
 * while the window is not in front. The same items as the sound, which a hidden window cannot play. */
export function useDesktopNotifications(items: InboxItem[], { loaded }: { loaded: boolean }): void {
  const known = useRef<Set<string> | null>(null);

  // When the app opens, not when the first agent needs something and the user is elsewhere.
  useEffect(() => {
    if (inDesktopApp()) void askForNotifications();
  }, []);

  useEffect(() => {
    if (!loaded || !inDesktopApp()) return;
    const urgent = items.filter((item) => urgentKinds.has(item.kind));
    const previous = known.current;
    known.current = new Set([...(previous ?? []), ...urgent.map((item) => item.id)]);
    if (!previous || document.hasFocus()) return;
    const added = urgent.filter((item) => !previous.has(item.id));
    if (added.length > SEPARATE) {
      void notifyDesktop(`${added.length} agents need you`, 'Open Inbox in Agentango.');
      return;
    }
    for (const item of added) void notifyDesktop(item.title, bodyOf(item));
  }, [items, loaded]);
}

function bodyOf(item: InboxItem): string {
  const text = item.summary.trim() || item.agent.data.name;
  return text.length > BODY_LENGTH ? `${text.slice(0, BODY_LENGTH - 1)}…` : text;
}
