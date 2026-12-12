import { describe, expect, it } from 'vitest';

import { demoAgents } from '../data/demo';
import { getInboxItems } from './actions';

describe('Inbox actions', () => {
  it('collects actionable items from visible agents', () => {
    const items = getInboxItems(demoAgents.filter((agent) => agent.data.project === 'Project Alpha'));
    expect(items.map((item) => item.kind)).toEqual(['approval', 'decision', 'review']);
    expect(items.every((item) => item.agent.data.project === 'Project Alpha')).toBe(true);
  });

  it('returns an empty inbox when agents have no actions', () => {
    expect(getInboxItems([{ ...demoAgents[0], data: { ...demoAgents[0].data, actions: [] } }])).toEqual([]);
  });
});
