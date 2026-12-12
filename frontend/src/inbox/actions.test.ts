import { describe, expect, it } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { getInboxItems } from './actions';

describe('Inbox actions', () => {
  it('collects actionable items from visible agents', () => {
    const items = getInboxItems(fixtureAgents.filter((agent) => agent.data.project === 'Project Alpha'));
    expect(items.map((item) => item.kind)).toEqual(['approval', 'decision', 'review']);
    expect(items.every((item) => item.agent.data.project === 'Project Alpha')).toBe(true);
  });

  it('returns an empty inbox when agents have no actions', () => {
    expect(getInboxItems([{ ...fixtureAgents[0], data: { ...fixtureAgents[0].data, actions: [] } }])).toEqual([]);
  });
});
