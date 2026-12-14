import { describe, expect, it, vi } from 'vitest';

import config from '../../vite.config';
import { closeWithBackend, type DevProxy } from './closeWithBackend';

function respond(complete: boolean) {
  const browser = { destroy: vi.fn() };
  let close = () => {};
  const proxy: DevProxy = {
    on: (_event, listener) => listener({ complete, once: (_close, onClose) => { close = onClose; } }, {}, browser),
  };
  closeWithBackend(proxy);
  return { browser, close: () => close() };
}

describe('development proxy', () => {
  it('closes the connection of the browser when the backend stops', () => {
    const { browser, close } = respond(false);
    expect(browser.destroy).not.toHaveBeenCalled();
    close();
    expect(browser.destroy).toHaveBeenCalledOnce();
  });

  it('leaves a complete response alone', () => {
    const { browser, close } = respond(true);
    close();
    expect(browser.destroy).not.toHaveBeenCalled();
  });

  it('is used for the API', () => {
    expect(config.server?.proxy?.['/api']).toMatchObject({ configure: closeWithBackend });
  });
});
