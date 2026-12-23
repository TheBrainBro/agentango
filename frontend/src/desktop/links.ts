import { openUrl } from '@tauri-apps/plugin-opener';

/** Only web and email addresses leave the app. */
const external = /^(https?|mailto):/i;

/** Opens an address in the default browser, through the desktop app. */
export function openInBrowser(address: string, open: (url: string) => Promise<void> = openUrl): void {
  open(address).catch((error: unknown) => console.error('The link could not open in the browser.', error));
}

/**
 * Opens links to other sites in the default browser. Only for the desktop app: its webview does
 * nothing on a plain click on a link that asks for a new window, such as `target="_blank"`.
 */
export function openLinksInBrowser(
  target: Document = document,
  open: (url: string) => Promise<void> = openUrl,
): () => void {
  const handleClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!(link instanceof HTMLAnchorElement) || !external.test(link.href)) return;
    if (link.protocol !== 'mailto:' && link.origin === target.location.origin) return;
    event.preventDefault();
    openInBrowser(link.href, open);
  };
  target.addEventListener('click', handleClick);
  return () => target.removeEventListener('click', handleClick);
}
