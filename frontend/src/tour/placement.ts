export type Box = { top: number; left: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Point = { top: number; left: number };

const GAP = 12;
const MARGIN = 16;

/** The part of the box that the window shows, or null when none of it is on screen. */
export function visiblePart(box: Box, viewport: Size): Box | null {
  const left = Math.max(box.left, 0);
  const top = Math.max(box.top, 0);
  const right = Math.min(box.left + box.width, viewport.width);
  const bottom = Math.min(box.top + box.height, viewport.height);
  if (right <= left || bottom <= top) return null;
  return { top, left, width: right - left, height: bottom - top };
}

export function grow(box: Box, by: number): Box {
  return { top: box.top - by, left: box.left - by, width: box.width + by * 2, height: box.height + by * 2 };
}

/**
 * Where the card goes: below the target, above it, to its right or to its left, the first side
 * where it fits. A target too big for any side, like the canvas, gets the card inside, near its
 * bottom. Without a target the card sits at the bottom center of the window.
 */
export function placeCard(target: Box | null, card: Size, viewport: Size): Point {
  const clampLeft = (left: number) => Math.min(Math.max(left, MARGIN), Math.max(MARGIN, viewport.width - card.width - MARGIN));
  const clampTop = (top: number) => Math.min(Math.max(top, MARGIN), Math.max(MARGIN, viewport.height - card.height - MARGIN));

  if (!target) {
    return { top: clampTop(viewport.height - card.height - MARGIN * 2), left: clampLeft((viewport.width - card.width) / 2) };
  }
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  const centeredLeft = clampLeft(target.left + (target.width - card.width) / 2);
  const centeredTop = clampTop(target.top + (target.height - card.height) / 2);

  if (bottom + GAP + card.height <= viewport.height - MARGIN) return { top: bottom + GAP, left: centeredLeft };
  if (target.top - GAP - card.height >= MARGIN) return { top: target.top - GAP - card.height, left: centeredLeft };
  if (right + GAP + card.width <= viewport.width - MARGIN) return { top: centeredTop, left: right + GAP };
  if (target.left - GAP - card.width >= MARGIN) return { top: centeredTop, left: target.left - GAP - card.width };
  return { top: clampTop(bottom - card.height - MARGIN * 2), left: centeredLeft };
}
