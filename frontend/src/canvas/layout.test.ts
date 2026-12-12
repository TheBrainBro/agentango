import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { buildProjectGroups } from './layout';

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
