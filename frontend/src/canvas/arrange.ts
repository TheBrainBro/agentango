import type { XYPosition } from '@xyflow/react';

import { AGENT_HEIGHT, AGENT_WIDTH } from './layout';

/** The distance between the dots of the canvas, which is also the grid that agents snap to. */
export const GRID = 28;
/** Between two agents that had to be moved apart. */
const MIN_GAP = GRID;

/** `horizontal` is a row, or a distribution from left to right. */
export type Direction = 'horizontal' | 'vertical';
type Positions = Record<string, XYPosition>;
/** An agent seen from the direction it is arranged in: its place on it, and its place across it. */
type Item = { id: string; along: number; across: number };

const sizes = {
  horizontal: { along: AGENT_WIDTH, across: AGENT_HEIGHT },
  vertical: { along: AGENT_HEIGHT, across: AGENT_WIDTH },
};

export function snapToGrid(value: number): number {
  return Math.round(value / GRID) * GRID;
}

/** The items in their order, already on the grid when it is on. */
function toItems(positions: Positions, direction: Direction, snap: boolean): Item[] {
  const place = snap ? snapToGrid : (value: number) => value;
  return Object.entries(positions)
    .map(([id, { x, y }]) => (direction === 'horizontal' ? { id, along: x, across: y } : { id, along: y, across: x }))
    // Agents at the same place keep the order that they have across.
    .sort((a, b) => a.along - b.along || a.across - b.across)
    .map((item) => ({ ...item, along: place(item.along), across: place(item.across) }));
}

function toPositions(items: Item[], direction: Direction): Positions {
  return Object.fromEntries(items.map(({ id, along, across }) =>
    [id, direction === 'horizontal' ? { x: along, y: across } : { x: across, y: along }]));
}

/** Puts agents in a row at the height of the highest one, or in a column at the leftmost one. Those
 * that would overlap move apart, in their order. */
export function alignAgents(positions: Positions, direction: Direction, snap: boolean): Positions {
  const size = sizes[direction].along;
  const items = toItems(positions, direction, snap);
  const line = Math.min(...items.map((item) => item.across));
  const step = snap ? Math.ceil((size + MIN_GAP) / GRID) * GRID : size + MIN_GAP;
  let previous = -Infinity;
  return toPositions(items.map((item) => {
    const along = item.along < previous + size ? previous + step : item.along;
    previous = along;
    return { ...item, along, across: line };
  }), direction);
}

/** Leaves the same space between agents, from the first one to the last one. When they do not fit
 * without overlapping, the last ones go further. */
export function distributeAgents(positions: Positions, direction: Direction, snap: boolean): Positions {
  const items = toItems(positions, direction, snap);
  if (items.length < 3) return positions;
  const size = sizes[direction];
  const first = items[0].along;
  const natural = (items[items.length - 1].along - first) / (items.length - 1);
  let step = snap ? snapToGrid(natural) : natural;
  // Only agents that are at the same height, or in the same column, can overlap.
  const needed = items.flatMap((item, index) => items.slice(index + 1)
    .map((other, distance) => ({ apart: Math.abs(item.across - other.across), steps: distance + 1 }))
    .filter(({ apart, steps }) => apart < size.across && step * steps < size.along)
    .map(({ steps }) => (size.along + MIN_GAP) / steps));
  if (needed.length > 0) {
    step = Math.max(...needed);
    if (snap) step = Math.ceil(step / GRID) * GRID;
  }
  return toPositions(items.map((item, index) => ({ ...item, along: first + step * index })), direction);
}
