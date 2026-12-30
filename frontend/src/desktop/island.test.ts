import { invoke } from '@tauri-apps/api/core';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InboxItem } from '../inbox/actions';
import { inDesktopApp } from '../notifications/desktop';
import { fixtureAgents } from '../test/fixtures';
import type { AgentData, AgentNode } from '../types/canvas';
import { islandState, useIsland } from './island';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock('../notifications/desktop', () => ({ inDesktopApp: vi.fn(() => true) }));

const agent = (id: string, project: string, data: Partial<AgentData> = {}): AgentNode => ({
  ...fixtureAgents[0],
  id,
  data: { ...fixtureAgents[0].data, name: id, project, provider: 'Codex', status: 'Idle', sessionStatus: undefined, task: '', ...data },
});

const item = (id: string, kind: InboxItem['kind'], owner: AgentNode): InboxItem => ({ id, kind, title: id, summary: '', age: '', agent: owner });

const projects = [{ id: 'p1', name: 'Agentango' }, { id: 'p2', name: 'BrainBro' }];
const backend = agent('Backend', 'p1', { status: 'Working', task: 'Implement the feature\nwith more lines' });
const devops = agent('DevOps', 'p1');
const idle = agent('Idle', 'p1');
const reviewer = agent('Reviewer', 'p2', { status: 'Working' });

describe('islandState', () => {
  it('shows who needs the user first, then who works, and leaves idle agents out', () => {
    const state = islandState([backend, devops, idle, reviewer], [item('a1', 'approval', devops), item('q1', 'question', devops)], projects);

    expect(state.working).toBe(2);
    expect(state.needYou).toBe(1);
    expect(state.projects).toEqual([
      {
        name: 'Agentango',
        agents: [
          { agentId: 'DevOps', actionId: 'a1', name: 'DevOps', provider: 'Codex', detail: 'Approval required', needsYou: true, status: 'Blocked' },
          { agentId: 'Backend', actionId: null, name: 'Backend', provider: 'Codex', detail: 'Implement the feature', needsYou: false, status: 'Working' },
        ],
      },
      {
        name: 'BrainBro',
        agents: [{ agentId: 'Reviewer', actionId: null, name: 'Reviewer', provider: 'Codex', detail: 'Working', needsYou: false, status: 'Working' }],
      },
    ]);
  });

  it('shortens a long task', () => {
    const long = agent('Long', 'p1', { status: 'Working', task: 'x'.repeat(300) });
    const [project] = islandState([long], [], projects).projects;
    expect(project.agents[0].detail).toHaveLength(120);
    expect(project.agents[0].detail.endsWith('…')).toBe(true);
  });
});

describe('useIsland', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    vi.mocked(inDesktopApp).mockReturnValue(true);
  });

  const setup = (enabled: boolean, agents: AgentNode[]) => renderHook(
    (props: { enabled: boolean; agents: AgentNode[] }) => useIsland(props.enabled, props.agents, [], projects, true),
    { initialProps: { enabled, agents } },
  );

  it('sends the state while on, only when it changes, and nothing to turn it off', () => {
    const { rerender } = setup(true, [backend]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenLastCalledWith('set_island', { state: islandState([backend], [], projects) });

    rerender({ enabled: true, agents: [{ ...backend }] });
    expect(invoke).toHaveBeenCalledTimes(1);

    rerender({ enabled: true, agents: [backend, reviewer] });
    expect(invoke).toHaveBeenCalledTimes(2);

    rerender({ enabled: false, agents: [backend, reviewer] });
    expect(invoke).toHaveBeenLastCalledWith('set_island', { state: null });
  });

  it('does nothing in a browser', () => {
    vi.mocked(inDesktopApp).mockReturnValue(false);
    setup(true, [backend]);
    expect(invoke).not.toHaveBeenCalled();
  });
});
