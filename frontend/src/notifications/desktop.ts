import { isTauri } from '@tauri-apps/api/core';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';

/** Whether the interface runs inside the Agentango desktop app, not in a browser. */
export function inDesktopApp(): boolean {
  return isTauri();
}

let allowed: Promise<boolean> | null = null;

/** Asks macOS for permission. It shows its dialog only the first time, and then answers with what the
 * user chose. */
export function askForNotifications(): Promise<boolean> {
  allowed ??= isPermissionGranted()
    .then((granted) => granted || requestPermission().then((answer) => answer === 'granted'))
    .catch(() => false);
  return allowed;
}

export async function notifyDesktop(title: string, body: string): Promise<void> {
  if (await askForNotifications()) sendNotification({ title, body });
}
