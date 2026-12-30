import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { IslandState } from '../desktop/island';
import type { IslandBridge, IslandShape } from './bridge';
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

const shape = (mode: IslandShape['mode']): IslandShape => ({ mode, bar: 32, gap: 185, width: 380, height: 212, radius: 22, openWidth: 380 });

function fakeBridge(first: IslandState | null, firstShape: IslandShape) {
  const handlers: { state?: (state: IslandState) => void; shape?: (shape: IslandShape) => void } = {};
  const bridge: IslandBridge = {
    ready: vi.fn(() => Promise.resolve({ state: first, shape: firstShape })),
    onState: (handler) => { handlers.state = handler; return () => undefined; },
    onShape: (handler) => { handlers.shape = handler; return () => undefined; },
    resize: vi.fn(),
    open: vi.fn(),
  };
  return { bridge, handlers };
}

async function setup(first: IslandState | null = state, firstShape = shape('open')) {
  const fake = fakeBridge(first, firstShape);
  const view = render(<Island bridge={fake.bridge} />);
  await act(async () => { await Promise.resolve(); });
  return { ...fake, view };
}

describe('Island', () => {
  it('follows the mode that the app gives it', async () => {
    const { view, handlers } = await setup(state, shape('rest'));
    const island = view.container.querySelector('.island')!;
    expect(island).toHaveClass('is-rest');

    act(() => handlers.shape?.(shape('wings')));
    expect(island).toHaveClass('is-wings');
    act(() => handlers.shape?.(shape('open')));
    expect(island).toHaveClass('is-open');
  });

  it('draws around the notch', async () => {
    const { view } = await setup(state, { mode: 'open', bar: 38, gap: 200, width: 400, height: 260, radius: 22, openWidth: 400 });
    const island = view.container.querySelector<HTMLElement>('.island')!;
    expect(island.style.getPropertyValue('--bar')).toBe('38px');
    expect(island.style.getPropertyValue('--gap')).toBe('200px');
    expect(island.style.getPropertyValue('--width')).toBe('400px');
    expect(island.style.getPropertyValue('--height')).toBe('260px');
    expect(island.style.getPropertyValue('--radius')).toBe('22px');
  });

  it('tells the app how tall it is when open, with the notch row', async () => {
    const { bridge } = await setup();
    expect(bridge.resize).toHaveBeenCalledWith(32);
  });

  it('shows the counts only in the bar, and only those that are not zero', async () => {
    const { handlers } = await setup();
    expect(screen.getByLabelText('1 needs you')).toBeInTheDocument();
    expect(screen.getByLabelText('1 working')).toHaveClass('is-extra');
    expect(screen.queryByText(/working/)).toBeNull();

    act(() => handlers.state?.({ ...state, working: 3, needYou: 0 }));
    expect(screen.queryByLabelText(/need you|needs you/)).toBeNull();
    expect(screen.getByLabelText('3 working')).not.toHaveClass('is-extra');
  });

  it('says when no agent works or needs the user, without zeros', async () => {
    await setup({ working: 0, needYou: 0, projects: [] });
    expect(screen.getByText('No agent works or needs you now.')).toBeInTheDocument();
    expect(screen.queryByText(/^0/)).toBeNull();
  });

  it('lists the agents and opens the chosen one, or the app, in the main window', async () => {
    const { bridge } = await setup();
    expect(screen.getByRole('region', { name: 'Agentango' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /DevOps/ }));
    expect(bridge.open).toHaveBeenLastCalledWith({ agentId: 'devops', actionId: 'a1' });
    fireEvent.click(screen.getByRole('button', { name: /Backend/ }));
    expect(bridge.open).toHaveBeenLastCalledWith({ agentId: 'backend', actionId: null });
    fireEvent.click(screen.getByRole('button', { name: 'Open Agentango' }));
    expect(bridge.open).toHaveBeenLastCalledWith(null);
  });

  it('keeps the list out of reach while closed', async () => {
    const { view } = await setup(state, shape('wings'));
    expect(view.container.querySelector('.island-panel')).toHaveAttribute('inert');
  });
});
