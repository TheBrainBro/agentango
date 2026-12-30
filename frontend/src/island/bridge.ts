import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import type { IslandState } from '../desktop/island';
import type { MenuBarChoice } from '../desktop/menuBar';

/** At rest it only covers the notch; with wings, an agent needs the user; open, the cursor is on it. */
export type IslandMode = 'rest' | 'wings' | 'open';

/** How the island sits around the notch: the height of the notch, the width in the middle that the
 * notch, or the tab in its place, covers, and the size and corners the island animates to. The
 * panel can be larger while it shrinks. */
export type IslandShape = {
  mode: IslandMode;
  bar: number;
  gap: number;
  width: number;
  height: number;
  radius: number;
  /** Open, the list has this width: it never reflows while the island grows. */
  openWidth: number;
};

/** What the island asks of the desktop app, apart so the tests can replace it. */
export type IslandBridge = {
  /** The last state that the main window sent, and the current shape. */
  ready: () => Promise<{ state: IslandState | null; shape: IslandShape | null }>;
  onState: (handler: (state: IslandState) => void) => () => void;
  onShape: (handler: (shape: IslandShape) => void) => () => void;
  /** How tall the island is when open. */
  resize: (height: number) => void;
  /** Shows the main window, on the chosen agent if there is one. */
  open: (choice: MenuBarChoice | null) => void;
};

function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  const stop = listen<T>(event, (message) => handler(message.payload));
  return () => { void stop.then((unlisten) => unlisten()).catch(() => undefined); };
}

export const desktopBridge: IslandBridge = {
  ready: () => invoke('island_ready'),
  onState: (handler) => subscribe('island-state', handler),
  onShape: (handler) => subscribe('island-shape', handler),
  resize: (height) => { void invoke('island_resize', { height }).catch(() => undefined); },
  open: (choice) => { void invoke('island_open', { choice }).catch(() => undefined); },
};
