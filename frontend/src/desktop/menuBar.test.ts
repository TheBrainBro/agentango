import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InboxItem } from '../inbox/actions';
import { inDesktopApp } from '../notifications/desktop';
import { fixtureAgents } from '../test/fixtures';
import type { AgentNode } from '../types/canvas';
import { menuBarProjects, useMenuBar, type MenuBarChoice } from './menuBar';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock('../notifications/desktop', () => ({ inDesktopApp: vi.fn(() => true) }));

const agent = (id: string, name: string, project: string): AgentNode => ({
  ...fixtureAgents[0],
  id,
  data: { ...fixtureAgents[0].data, name, project },
});

const item = (id: string, kind: InboxItem['kind'], owner: AgentNode): InboxItem => ({
  id, kind, title: id, summary: '', age: '', agent: owner,
});

const backend = agent('backend', 'Backend', 'p1');
const devops = agent('devops', 'DevOps', 'p1');
const reviewer = agent('reviewer', 'Reviewer', 'p2');
const projects = [{ id: 'p2', name: 'BrainBro' }, { id: 'p1', name: 'Agentango' }];

describe('menuBarProjects', () => {
  it('lists each agent once, by project, with its most urgent item', () => {
    const items = [
      item('e1', 'error', backend),
      item('a1', 'approval', backend),
      item('q1', 'question', devops),
      item('r1', 'review', reviewer),
    ];
    expect(menuBarProjects(items, projects)).toEqual([
      { name: 'BrainBro', agents: [{ agentId: 'reviewer', actionId: 'r1', name: 'Reviewer', reason: 'Asks for your review' }] },
      {
        name: 'Agentango',
        agents: [
          { agentId: 'backend', actionId: 'e1', name: 'Backend', reason: 'Stopped with an error (+1)' },
          { agentId: 'devops', actionId: 'q1', name: 'DevOps', reason: 'Asks a question' },
        ],
      },
    ]);
  });

  it('leaves out projects where no one waits, and keeps agents of an unknown project', () => {
    const stray = agent('stray', 'Stray', 'gone');
    expect(menuBarProjects([item('b1', 'blocker', stray)], projects)).toEqual([
      { name: 'Other project', agents: [{ agentId: 'stray', actionId: 'b1', name: 'Stray', reason: 'Blocked' }] },
    ]);
  });
});

describe('useMenuBar', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    vi.mocked(listen).mockClear();
    vi.mocked(inDesktopApp).mockReturnValue(true);
  });

  const setup = (items: InboxItem[], loaded = true, onOpen = vi.fn()) => renderHook(
    (props: { items: InboxItem[]; loaded: boolean }) => useMenuBar(props.items, projects, { loaded: props.loaded, onOpen }),
    { initialProps: { items, loaded } },
  );

  it('sends the list once it loads, and again only when it changes', () => {
    const first = [item('a1', 'approval', backend)];
    const { rerender } = setup(first, false);
    expect(invoke).not.toHaveBeenCalled();

    rerender({ items: first, loaded: true });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenLastCalledWith('set_attention', { projects: menuBarProjects(first, projects) });

    rerender({ items: [item('a1', 'approval', backend)], loaded: true });
    expect(invoke).toHaveBeenCalledTimes(1);

    rerender({ items: [], loaded: true });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('set_attention', { projects: [] });
  });

  it('opens what the user chooses in the menu', async () => {
    const onOpen = vi.fn();
    setup([], true, onOpen);
    const handler = vi.mocked(listen).mock.calls[0][1] as (event: { payload: MenuBarChoice }) => void;
    expect(vi.mocked(listen).mock.calls[0][0]).toBe('open-agent');
    handler({ payload: { agentId: 'backend', actionId: 'a1' } });
    await Promise.resolve();
    expect(onOpen).toHaveBeenCalledWith({ agentId: 'backend', actionId: 'a1' });
  });

  it('does nothing in a browser', () => {
    vi.mocked(inDesktopApp).mockReturnValue(false);
    setup([item('a1', 'approval', backend)]);
    expect(invoke).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });
});
