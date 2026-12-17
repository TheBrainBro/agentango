type BackendResponse = { complete: boolean; once: (event: 'close', listener: () => void) => unknown };
type BrowserResponse = { destroy: () => unknown };
// The types of Vite extend the ones of Node, which are not installed, so they do not have `on`.
export type DevProxy = { on: (event: 'proxyRes', listener: (backend: BackendResponse, request: unknown, browser: BrowserResponse) => void) => unknown };

/** When the backend stops in the middle of a response, the proxy of Vite keeps the one of the browser
 * open. The event stream would look connected for ever, and never reconnect. */
export function closeWithBackend(proxy: object): void {
  (proxy as DevProxy).on('proxyRes', (backend, _request, browser) => {
    backend.once('close', () => {
      if (!backend.complete) browser.destroy();
    });
  });
}
