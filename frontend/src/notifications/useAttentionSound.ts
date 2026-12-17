import { useEffect, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { alerts, type NotificationPreferences } from './preferences';
import { playAttentionSound, unlockSound } from './sound';

/** Plays a sound when a decision, a blocker or an error enters Inbox, for the kinds turned on in
 * Settings. Work ready for review is silent. What was already there when the app loaded stays
 * silent, and so does the same item arriving again, or arriving while sounds were off or do not
 * disturb was on. */
export function useAttentionSound(items: InboxItem[], { preferences, loaded }: { preferences: NotificationPreferences; loaded: boolean }): void {
  const known = useRef<Set<string> | null>(null);
  const enabled = preferences.sound;

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('pointerdown', unlockSound);
    window.addEventListener('keydown', unlockSound);
    return () => {
      window.removeEventListener('pointerdown', unlockSound);
      window.removeEventListener('keydown', unlockSound);
    };
  }, [enabled]);

  useEffect(() => {
    if (!loaded) return;
    const previous = known.current;
    known.current = new Set([...(previous ?? []), ...items.map((item) => item.id)]);
    if (!enabled || !previous) return;
    const now = Date.now();
    if (items.some((item) => !previous.has(item.id) && alerts(item.kind, preferences, now))) playAttentionSound(preferences.tone);
  }, [enabled, items, loaded, preferences]);
}
