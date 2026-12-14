import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { buildProjectGroups, moveProjectAgents, projectAt, syncCanvasNodes } from './layout';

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

  it('summarizes repositories', () => {
    const alpha = buildProjectGroups(fixtureAgents)[0];

    expect(alpha.data.repositories).toEqual(['campaign-service', 'customer-console']);
  });
});

describe('syncCanvasNodes', () => {
  it('updates the data and keeps the size, the selection and the position being dragged', () => {
    const [first, second] = fixtureAgents;
    const measured = { width: 248, height: 144 };
    const current = [
      { ...first, measured, selected: true, position: { x: 1, y: 1 } },
      { ...second, measured, position: { x: 2, y: 2 } },
    ];
    const next = [{ ...first, data: { ...first.data, task: 'New task' } }, second, fixtureAgents[2]];

    const synced = syncCanvasNodes(current, next, new Set([first.id]));

    expect(synced[0]).toMatchObject({ measured, selected: true, position: { x: 1, y: 1 }, data: { task: 'New task' } });
    expect(synced[1]).toMatchObject({ measured, position: second.position });
    expect(synced[2]).toBe(fixtureAgents[2]);
  });
});

describe('moveProjectAgents', () => {
  it('moves every agent the same distance as the area', () => {
    const moved = moveProjectAgents({ a: { x: 10, y: 20 }, b: { x: 300, y: -40 } }, { x: -62, y: -128 }, { x: 38, y: -178 });

    expect(moved).toEqual({ a: { x: 110, y: -30 }, b: { x: 400, y: -90 } });
  });

  it('leaves the area where it was dropped when it is built again', () => {
    const [group, other] = buildProjectGroups(fixtureAgents);
    const agents = fixtureAgents.filter((agent) => agent.data.project === group.data.projectId);
    const target = { x: group.position.x + 500, y: group.position.y - 250 };
    const positions = moveProjectAgents(
      Object.fromEntries(agents.map((agent) => [agent.id, agent.position])),
      group.position,
      target,
    );

    const rebuilt = buildProjectGroups(fixtureAgents.map((agent) =>
      positions[agent.id] ? { ...agent, position: positions[agent.id] } : agent,
    ));

    expect(rebuilt[0]).toMatchObject({ position: target, initialWidth: group.initialWidth, initialHeight: group.initialHeight });
    expect(rebuilt[1]).toEqual(other);
  });
});

describe('projectAt', () => {
  const [group] = buildProjectGroups(fixtureAgents);

  it('finds the project under a point', () => {
    const { x, y } = group.position;

    expect(projectAt([group], { x: x + 5, y: y + 5 })).toBe(group.data.projectId);
    expect(projectAt([group], { x: x - 5, y: y + 5 })).toBeUndefined();
  });

  it('finds the one on top when two overlap', () => {
    const top = { ...group, data: { ...group.data, projectId: 'top' } };

    expect(projectAt([group, top], group.position)).toBe('top');
  });
});
