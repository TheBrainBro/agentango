import { describe, expect, it } from 'vitest';

import canvasCss from './canvas/canvas.css?raw';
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

  it('draws no second field inside the knowledge search, in any theme', () => {
    // The themed rule for every input is more specific than a plain one, and painted its own box inside.
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    const rules = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
    style.remove();
    const transparent = (selector: string) => rules.some((rule) => rule.selectorText.replaceAll('"', "'").split(',').map((part) => part.trim()).includes(selector) && rule.style.getPropertyValue('background-color') === 'transparent');
    expect(transparent(".knowledge-search input[type='search']")).toBe(true);
    expect(transparent("html[data-theme='dark'] .knowledge-search input[type='search']")).toBe(true);
    expect(transparent("html:not([data-theme]) .knowledge-search input[type='search']")).toBe(true);
  });

  it('keeps the neutrals of the dark theme near-black, without a violet tint', () => {
    // A violet neutral has blue as its highest channel and green as its lowest. Only a barely visible
    // tint is allowed; the saturated violet of the brand is decoration and stays.
    const tinted: string[] = [];
    for (const sheet of [css, canvasCss]) {
      const style = document.createElement('style');
      style.textContent = sheet;
      document.head.append(style);
      const rules = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
      style.remove();
      for (const rule of rules) {
        if (!/data-theme=["']dark["']|html:not\(\[data-theme\]\)/.test(rule.selectorText)) continue;
        for (const color of rule.style.cssText.matchAll(/#([0-9a-f]{6})\b|rgba?\((\d+),\s*(\d+),\s*(\d+)/gi)) {
          const [red, green, blue] = color[1]
            ? [0, 2, 4].map((index) => parseInt(color[1].slice(index, index + 2), 16))
            : [color[2], color[3], color[4]].map(Number);
          const violet = blue >= red && red >= green;
          if (violet && blue - green > 6 && blue - green <= 40) tinted.push(`${rule.selectorText}: ${color[0]}`);
        }
      }
    }
    expect(tinted).toEqual([]);
  });
});
