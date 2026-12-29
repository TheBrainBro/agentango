import { describe, expect, it } from 'vitest';

import { describeActivity, summarizeActivity } from './activity';

describe('project activity', () => {
  it('counts the agents of each project, without the idle ones', () => {
    const activity = summarizeActivity([
      { project: 'alpha', status: 'Working' },
      { project: 'alpha', status: 'Blocked' },
      { project: 'alpha', status: 'Working' },
      { project: 'beta', status: 'Blocked' },
      { project: 'gamma', status: 'Idle' },
    ]);
    expect([...activity]).toEqual([
      ['alpha', { working: 2, blocked: 1 }],
      ['beta', { working: 0, blocked: 1 }],
    ]);
  });

  it('says first what needs the user', () => {
    expect(describeActivity({ working: 2, blocked: 0 })).toBe('2 working');
    expect(describeActivity({ working: 0, blocked: 2 })).toBe('2 need your attention');
    expect(describeActivity({ working: 2, blocked: 1 })).toBe('1 needs your attention, 2 working');
  });
});
