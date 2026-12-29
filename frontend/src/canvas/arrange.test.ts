import { describe, expect, it } from 'vitest';

import { alignAgents, distributeAgents, GRID } from './arrange';
import { AGENT_HEIGHT, AGENT_WIDTH } from './layout';

const onGrid = (positions: Record<string, { x: number; y: number }>) =>
  Object.values(positions).every(({ x, y }) => x % GRID === 0 && y % GRID === 0);

describe('alignAgents', () => {
  it('makes a row at the height of the highest agent, and keeps the rest of their place', () => {
    expect(alignAgents({ a: { x: 700, y: 90 }, b: { x: 0, y: 40 }, c: { x: 300, y: 200 } }, 'horizontal', false))
      .toEqual({ a: { x: 700, y: 40 }, b: { x: 0, y: 40 }, c: { x: 300, y: 40 } });
  });

  it('makes a column at the leftmost agent', () => {
    expect(alignAgents({ a: { x: 50, y: 0 }, b: { x: 10, y: 200 } }, 'vertical', false))
      .toEqual({ a: { x: 10, y: 0 }, b: { x: 10, y: 200 } });
  });

  it('moves apart agents that were stacked, in their order', () => {
    const row = alignAgents({ low: { x: 0, y: 400 }, high: { x: 0, y: 0 }, middle: { x: 0, y: 200 } }, 'horizontal', false);
    const step = AGENT_WIDTH + GRID;
    expect(row).toEqual({ high: { x: 0, y: 0 }, middle: { x: step, y: 0 }, low: { x: step * 2, y: 0 } });
    expect(alignAgents(row, 'horizontal', false)).toEqual(row);
  });

  it('ends on the grid when it is on, without overlaps', () => {
    const row = alignAgents({ a: { x: 3, y: 17 }, b: { x: 255, y: 30 }, c: { x: 260, y: 300 } }, 'horizontal', true);
    expect(onGrid(row)).toBe(true);
    expect(row.b.x - row.a.x).toBeGreaterThanOrEqual(AGENT_WIDTH);
    expect(row.c.x - row.b.x).toBeGreaterThanOrEqual(AGENT_WIDTH);
  });
});

describe('distributeAgents', () => {
  it('leaves the same space between them, and the first and the last where they were', () => {
    expect(distributeAgents({ a: { x: 0, y: 5 }, b: { x: 310, y: 9 }, c: { x: 800, y: 0 } }, 'horizontal', false))
      .toEqual({ a: { x: 0, y: 5 }, b: { x: 400, y: 9 }, c: { x: 800, y: 0 } });
  });

  it('goes further when they do not fit', () => {
    const step = AGENT_HEIGHT + GRID;
    expect(distributeAgents({ a: { x: 0, y: 0 }, b: { x: 0, y: 20 }, c: { x: 0, y: 200 } }, 'vertical', false))
      .toEqual({ a: { x: 0, y: 0 }, b: { x: 0, y: step }, c: { x: 0, y: step * 2 } });
  });

  it('does not spread agents that cannot overlap', () => {
    expect(distributeAgents({ a: { x: 0, y: 0 }, b: { x: 10, y: 200 }, c: { x: 100, y: 400 } }, 'horizontal', false).c.x).toBe(100);
  });

  it('keeps equal spaces on the grid when it is on', () => {
    const { a, b, c } = distributeAgents({ a: { x: 3, y: 0 }, b: { x: 310, y: 0 }, c: { x: 805, y: 0 } }, 'horizontal', true);
    expect(onGrid({ a, b, c })).toBe(true);
    expect(b.x - a.x).toBe(c.x - b.x);
  });

  it('needs three agents', () => {
    const two = { a: { x: 3, y: 0 }, b: { x: 310, y: 0 } };
    expect(distributeAgents(two, 'horizontal', true)).toEqual(two);
  });
});
