import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import type { IslandState } from '../desktop/island';
import type { MenuBarChoice } from '../desktop/menuBar';

/** What the island asks of the desktop app, apart so the tests can replace it. */
export type IslandBridge = {
  /** The last state that the main window sent, if it sent one. */
  ready: () => Promise<IslandState | null>;
  onState: (handler: (state: IslandState) => void) => () => void;
  /** The user clicked elsewhere. */
  onCollapse: (handler: () => void) => () => void;
  resize: (expanded: boolean, height: number) => void;
  /** Shows the main window, on the chosen agent if there is one. */
  open: (choice: MenuBarChoice | null) => void;
};

function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  const stop = listen<T>(event, (message) => handler(message.payload));
  return () => { void stop.then((unlisten) => unlisten()).catch(() => undefined); };
}

export const desktopBridge: IslandBridge = {
  ready: () => invoke<IslandState | null>('island_ready'),
  onState: (handler) => subscribe('island-state', handler),
  onCollapse: (handler) => subscribe('island-collapse', () => handler()),
  resize: (expanded, height) => { void invoke('island_resize', { expanded, height }).catch(() => undefined); },
  open: (choice) => { void invoke('island_open', { choice }).catch(() => undefined); },
};
