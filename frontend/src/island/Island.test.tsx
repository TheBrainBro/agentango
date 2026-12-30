import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { IslandState } from '../desktop/island';
import type { IslandBridge } from './bridge';
import { Island } from './Island';

const state: IslandState = {
  working: 1,
  needYou: 1,
  projects: [{
    name: 'Agentango',
    agents: [
      { agentId: 'devops', actionId: 'a1', name: 'DevOps', provider: 'Codex', detail: 'Approval required', needsYou: true, status: 'Blocked' },
      { agentId: 'backend', actionId: null, name: 'Backend', provider: 'Claude Code', detail: 'Implement the feature', needsYou: false, status: 'Working' },
    ],
  }],
};

function fakeBridge(first: IslandState | null = state) {
  const handlers: { state?: (state: IslandState) => void; collapse?: () => void } = {};
  const bridge: IslandBridge = {
    ready: vi.fn(() => Promise.resolve(first)),
    onState: (handler) => { handlers.state = handler; return () => undefined; },
    onCollapse: (handler) => { handlers.collapse = handler; return () => undefined; },
    resize: vi.fn(),
    open: vi.fn(),
  };
  return { bridge, handlers };
}

async function setup(first?: IslandState | null) {
  const fake = fakeBridge(first);
  render(<Island bridge={fake.bridge} />);
  await act(async () => { await Promise.resolve(); });
  return fake;
}

describe('Island', () => {
  it('shows how many agents work and need the user', async () => {
    await setup();
    expect(screen.getByText('1 working')).toBeInTheDocument();
    expect(screen.getByText('1 needs you')).toBeInTheDocument();
  });

  it('opens into the agents, and closes when the user clicks elsewhere', async () => {
    const { bridge, handlers } = await setup();
    expect(bridge.resize).toHaveBeenLastCalledWith(false, expect.any(Number));

    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango Island' }));
    expect(bridge.resize).toHaveBeenLastCalledWith(true, expect.any(Number));
    expect(screen.getByRole('region', { name: 'Agentango' })).toBeInTheDocument();
    expect(screen.getByText('Approval required')).toBeInTheDocument();
    expect(screen.getByText('Implement the feature')).toBeInTheDocument();

    act(() => handlers.collapse?.());
    expect(screen.queryByText('Approval required')).toBeNull();
    expect(bridge.resize).toHaveBeenLastCalledWith(false, expect.any(Number));
  });

  it('opens the chosen agent, or the app, in the main window', async () => {
    const { bridge } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango Island' }));
    fireEvent.click(screen.getByRole('button', { name: /DevOps/ }));
    expect(bridge.open).toHaveBeenLastCalledWith({ agentId: 'devops', actionId: 'a1' });

    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango Island' }));
    fireEvent.click(screen.getByRole('button', { name: /Backend/ }));
    expect(bridge.open).toHaveBeenLastCalledWith({ agentId: 'backend', actionId: null });

    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango Island' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango' }));
    expect(bridge.open).toHaveBeenLastCalledWith(null);
  });

  it('follows the state that the main window sends', async () => {
    const { handlers } = await setup(null);
    expect(screen.getByText('0 working')).toBeInTheDocument();

    act(() => handlers.state?.({ ...state, working: 3, needYou: 0 }));
    expect(screen.getByText('3 working')).toBeInTheDocument();
    expect(screen.getByText('0 need you')).toBeInTheDocument();
  });

  it('says when no agent works or needs the user', async () => {
    await setup({ working: 0, needYou: 0, projects: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango Island' }));
    expect(screen.getByText('No agent works or needs you now.')).toBeInTheDocument();
  });
});
