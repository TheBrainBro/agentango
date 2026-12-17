import { useEffect, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { playAttentionSound, unlockSound } from './sound';

export const urgentKinds: ReadonlySet<InboxItem['kind']> = new Set(['approval', 'question', 'error', 'blocker', 'handoff']);

/** Plays a sound when a decision, a blocker or an error enters Inbox. Work ready for review is silent. What was already there when the app
 * loaded stays silent, and so does the same item arriving again. */
export function useAttentionSound(items: InboxItem[], { enabled, loaded }: { enabled: boolean; loaded: boolean }): void {
  const known = useRef<Set<string> | null>(null);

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
    const urgent = items.filter((item) => urgentKinds.has(item.kind)).map((item) => item.id);
    const previous = known.current;
    known.current = new Set([...(previous ?? []), ...urgent]);
    if (enabled && previous && urgent.some((id) => !previous.has(id))) playAttentionSound();
  }, [enabled, items, loaded]);
}
