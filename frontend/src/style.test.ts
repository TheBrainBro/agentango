import { describe, expect, it } from 'vitest';

import css from './style.css?raw';

/** The rules of the style sheet whose selector reaches a select, with their declarations. */
function selectRules() {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const rules = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
  style.remove();
  return rules.filter((rule) => rule.selectorText.split(',').some((selector) => {
    const last = selector.trim().split(/[\s>+~]+/).pop() ?? '';
    return /^select(?![\w-])/.test(last) || last.includes('.settings-select');
  }));
}

describe('style sheet', () => {
  it('never resets the drawn arrow of a select with the background shorthand', () => {
    // The shorthand also sets background-repeat back to repeat, and the arrow then fills the select.
    const shorthand = selectRules().filter((rule) => /(^|;)\s*background\s*:/.test(rule.style.cssText));
    expect(shorthand.map((rule) => rule.selectorText)).toEqual([]);
    expect(selectRules().some((rule) => rule.style.getPropertyValue('background-repeat') === 'no-repeat')).toBe(true);
  });
});
