import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openLinksInBrowser } from './links';

function link(href: string, text = 'Link'): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.target = '_blank';
  anchor.innerHTML = `<span>${text}</span>`;
  document.body.append(anchor);
  return anchor;
}

function click(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  target.dispatchEvent(event);
  return event;
}

describe('openLinksInBrowser', () => {
  let open: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>;
  let stop: () => void;

  beforeEach(() => {
    open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
    stop = openLinksInBrowser(document, open);
  });

  afterEach(() => {
    stop();
    document.body.innerHTML = '';
  });

  it('opens a link to another site in the default browser, instead of the webview', () => {
    const anchor = link('https://github.com/TheBrainBro/agentango/pull/1');

    const event = click(anchor.querySelector('span')!);

    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://github.com/TheBrainBro/agentango/pull/1');
  });

  it('opens email links in the default app', () => {
    const event = click(link('mailto:someone@example.com'));

    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('mailto:someone@example.com');
  });

  it('leaves links of the interface itself and other schemes to the page', () => {
    const own = click(link(`${window.location.origin}/projects`));
    const file = click(link('file:///etc/hosts'));

    expect(own.defaultPrevented).toBe(false);
    expect(file.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('leaves clicks that the page already handled, and other buttons', () => {
    const anchor = link('https://example.com');
    anchor.addEventListener('click', (event) => event.preventDefault());

    click(anchor);
    click(link('https://example.org'), { button: 1 });

    expect(open).not.toHaveBeenCalled();
  });

  it('stops when asked', () => {
    stop();

    const event = click(link('https://example.com'));

    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
