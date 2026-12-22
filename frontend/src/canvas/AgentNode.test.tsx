import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';

const canvas = vi.hoisted(() => ({ zoom: 1, updateNodeInternals: vi.fn() }));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@xyflow/react')>(),
  useViewportStore: (selector: (state: { transform: [number, number, number] }) => unknown) => selector({ transform: [0, 0, canvas.zoom] }),
  useUpdateNodeInternals: () => canvas.updateNodeInternals,
}));

const card = (agent: AgentNodeType) => (
  <ReactFlowProvider><AgentNode {...(agent as unknown as NodeProps<AgentNodeType>)} /></ReactFlowProvider>
);

describe('agent card', () => {
  beforeEach(() => {
    canvas.zoom = 1;
    canvas.updateNodeInternals.mockClear();
  });

  it('measures its connection points again only when the card changes its size', () => {
    const { rerender } = render(card(fixtureAgents[0]));
    canvas.updateNodeInternals.mockClear();
    canvas.zoom = 0.8;
    rerender(card(fixtureAgents[0]));
    expect(canvas.updateNodeInternals).not.toHaveBeenCalled();
    canvas.zoom = 0.4;
    rerender(card(fixtureAgents[0]));
    expect(canvas.updateNodeInternals).toHaveBeenCalledExactlyOnceWith(fixtureAgents[0].id);
  });

  it('says whose work it still waits for', () => {
    const agent = fixtureAgents[0];
    render(card({ ...agent, data: { ...agent.data, waitingFor: ['Tester', 'Writer'] } }));
    expect(screen.getByText('Waiting for Tester, Writer')).toBeInTheDocument();
  });

  it('does not present a finished task as the current one', () => {
    const agent = fixtureAgents[0];
    render(card({ ...agent, data: { ...agent.data, status: 'Idle', sessionId: 'session-1', sessionStatus: 'completed', task: 'Old task' } }));
    expect(screen.getByRole('article', { name: /Idle, Ready for a new task$/ })).toBeInTheDocument();
    expect(screen.queryByTitle('Old task')).not.toBeInTheDocument();
  });

  it('says only once that an agent without a task is ready', () => {
    const agent = fixtureAgents[0];
    render(card({ ...agent, data: { ...agent.data, status: 'Idle', sessionId: undefined, sessionStatus: undefined } }));
    expect(screen.getByText('Ready for a new task')).toBeInTheDocument();
    expect(screen.queryByText('Ready when you are')).not.toBeInTheDocument();
  });

  it('still says that an agent waits for the next message in its conversation', () => {
    const agent = fixtureAgents[0];
    render(card({ ...agent, data: { ...agent.data, status: 'Idle', sessionId: 'session-1', sessionStatus: 'waiting_for_input', task: 'Review the login' } }));
    expect(screen.getByText('Review the login')).toBeInTheDocument();
    expect(screen.getByText('Waiting for your next message')).toBeInTheDocument();
  });
});
