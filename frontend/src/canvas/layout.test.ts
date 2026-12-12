import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { buildProjectGroups, syncCanvasNodes } from './layout';

describe('buildProjectGroups', () => {
  it('creates one spacious group per project', () => {
    const groups = buildProjectGroups(fixtureAgents);

    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.data.project)).toEqual([
      'Project Alpha',
      'Project Beta',
    ]);
    expect(groups[0].data.agentCount).toBe(3);
    expect(groups[0].style?.width).toEqual(expect.any(Number));
    expect(groups[0].style?.height).toEqual(expect.any(Number));
  });

  it('summarizes repositories and attention state', () => {
    const alpha = buildProjectGroups(fixtureAgents)[0];

    expect(alpha.data.repositories).toEqual(['campaign-service', 'customer-console']);
    expect(alpha.data.attentionCount).toBe(1);
  });
});

describe('syncCanvasNodes', () => {
  it('updates the data and keeps the size, the selection and the position being dragged', () => {
    const [first, second] = fixtureAgents;
    const measured = { width: 248, height: 164 };
    const current = [
      { ...first, measured, selected: true, position: { x: 1, y: 1 } },
      { ...second, measured, position: { x: 2, y: 2 } },
    ];
    const next = [{ ...first, data: { ...first.data, task: 'New task' } }, second, fixtureAgents[2]];

    const synced = syncCanvasNodes(current, next, first.id);

    expect(synced[0]).toMatchObject({ measured, selected: true, position: { x: 1, y: 1 }, data: { task: 'New task' } });
    expect(synced[1]).toMatchObject({ measured, position: second.position });
    expect(synced[2]).toBe(fixtureAgents[2]);
  });
});
