import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { keepBackspaceFromGoingBack } from './backspace';

function pressBackspace(target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe('keepBackspaceFromGoingBack', () => {
  let stop: () => void;

  beforeEach(() => {
    stop = keepBackspaceFromGoingBack();
  });

  afterEach(() => {
    stop();
    document.body.innerHTML = '';
  });

  it('cancels Backspace outside a text field, so the page does not go back', () => {
    const button = document.createElement('button');
    document.body.append(button);

    expect(pressBackspace(button).defaultPrevented).toBe(true);
    expect(pressBackspace(document.body).defaultPrevented).toBe(true);
  });

  it('cancels Backspace on inputs that do not take text', () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const readOnly = document.createElement('textarea');
    readOnly.readOnly = true;
    document.body.append(checkbox, readOnly);

    expect(pressBackspace(checkbox).defaultPrevented).toBe(true);
    expect(pressBackspace(readOnly).defaultPrevented).toBe(true);
  });

  it('lets Backspace delete text in text fields', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(input, textarea, editable);

    expect(pressBackspace(input).defaultPrevented).toBe(false);
    expect(pressBackspace(textarea).defaultPrevented).toBe(false);
    expect(pressBackspace(editable).defaultPrevented).toBe(false);
  });

  it('leaves other keys alone', () => {
    const event = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});
