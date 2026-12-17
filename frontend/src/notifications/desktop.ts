import { isTauri } from '@tauri-apps/api/core';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';

/** Whether the interface runs inside the Agentango desktop app, not in a browser. */
export function inDesktopApp(): boolean {
  return isTauri();
}

let allowed: Promise<boolean> | null = null;

/** Asks macOS once, the first time there is something to show. */
function permission(): Promise<boolean> {
  allowed ??= isPermissionGranted()
    .then((granted) => granted || requestPermission().then((answer) => answer === 'granted'))
    .catch(() => false);
  return allowed;
}

/** Returns whether macOS allows Agentango to show it. */
export async function notifyDesktop(title: string, body: string): Promise<boolean> {
  if (!(await permission())) return false;
  sendNotification({ title, body });
  return true;
}
