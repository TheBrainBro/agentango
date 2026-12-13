import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import type { AgentAction, AgentNode } from '../types/canvas';
import { AgentConversation } from './AgentConversation';
import { AgentState } from './AgentState';

const agentWith = (events: string[]): AgentNode & { data: { actions: AgentAction[] } } => ({
  ...fixtureAgents[0],
  data: {
    ...fixtureAgents[0].data,
    events: events.map((content) => ({ id: content, type: 'activity' as const, content })),
    actions: [{ id: 'approval-1', kind: 'approval' as const, title: 'Allow Bash?', summary: 'Run tests', age: 'Now', resolvable: true }],
  },
});

const conversation = (events: string[]) => (
  <AgentConversation agent={agentWith(events)} draft="" models={[]} onDraftChange={vi.fn()} onModelChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />
);

function sizeTimeline(timeline: HTMLElement) {
  Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 200 });
}

afterEach(() => vi.unstubAllGlobals());

describe('Agent conversation', () => {
  it('keeps the approvals and the composer out of the scrolling timeline', () => {
    render(conversation(['First']));
    const timeline = screen.getByRole('region', { name: 'Activity timeline' });

    expect(timeline).toContainElement(screen.getByText('First'));
    expect(timeline).not.toContainElement(screen.getByRole('button', { name: 'Approve' }));
    expect(timeline).not.toContainElement(screen.getByRole('textbox'));
  });

  it('follows new activity only while the user is at the end', () => {
    const { rerender } = render(conversation(['First']));
    const timeline = screen.getByRole('region', { name: 'Activity timeline' });
    sizeTimeline(timeline);

    rerender(conversation(['First', 'Second']));
    expect(timeline.scrollTop).toBe(1000);

    timeline.scrollTop = 100;
    fireEvent.scroll(timeline);
    rerender(conversation(['First', 'Second', 'Third']));
    expect(timeline.scrollTop).toBe(100);
  });

  it('stays at the end when the timeline gets shorter, unless the user scrolled up', () => {
    let resize = () => {};
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    render(conversation(['First']));
    const timeline = screen.getByRole('region', { name: 'Activity timeline' });
    sizeTimeline(timeline);

    resize();
    expect(timeline.scrollTop).toBe(1000);

    timeline.scrollTop = 100;
    fireEvent.scroll(timeline);
    resize();
    expect(timeline.scrollTop).toBe(100);
  });

  it('shows the whole command of an approval, and the buttons after it', () => {
    const command = `gh issue list ${'--label example '.repeat(60)}--json number`;
    const agent = agentWith([]);
    agent.data.actions = [{ ...agent.data.actions[0], tool: { kind: 'command', name: 'Bash', detail: command, description: 'List issues' } }];
    render(<AgentConversation agent={agent} draft="" models={[]} onDraftChange={vi.fn()} onModelChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />);
    const terminal = screen.getByLabelText('Requested action');

    expect(terminal).toHaveTextContent(command);
    expect(screen.getByText('List issues')).toBeInTheDocument();
    expect(terminal.compareDocumentPosition(screen.getByRole('button', { name: 'Approve' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows the reason of an approval once when there is nothing else to show', () => {
    const agent = agentWith([]);
    agent.data.actions = [{ ...agent.data.actions[0], summary: 'Codex wants to perform a file change. Fix the tests', tool: { kind: 'edit', name: '', detail: '', description: 'Fix the tests' } }];
    render(<AgentConversation agent={agent} draft="" models={[]} onDraftChange={vi.fn()} onModelChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />);

    expect(screen.getAllByText(/Fix the tests/)).toHaveLength(1);
  });

  it('shows the message of the user as a bubble, without a visible label', () => {
    const agent = agentWith([]);
    agent.data.events = [{ id: '1', type: 'user', content: 'Review the issues' }];
    render(<AgentConversation agent={agent} draft="" models={[]} onDraftChange={vi.fn()} onModelChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />);

    expect(screen.getByText('Review the issues').closest('li')).toHaveClass('is-user');
    expect(screen.getByText(/Your message/)).toHaveClass('sr-only');
  });

  it('shows that the agent is thinking only while it works', () => {
    const agent = agentWith(['First']);
    const show = (data: Partial<AgentNode['data']>) => (
      <AgentConversation agent={{ ...agent, data: { ...agent.data, actions: [], ...data } }} draft="" models={[]} onDraftChange={vi.fn()} onModelChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />
    );
    const { rerender } = render(show({ status: 'Working', sessionStatus: 'running' }));
    expect(screen.getByText('Thinking…')).toBeInTheDocument();

    rerender(show({ status: 'Idle', sessionStatus: 'waiting_for_input' }));
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
  });
});

describe('Agent state dot', () => {
  it.each([['Working', 1], ['Blocked', 1], ['Idle', 0]] as const)('when the agent is %s, shows %i', (status, dots) => {
    const { container } = render(<AgentState data={{ ...fixtureAgents[0].data, status, sessionStatus: undefined }} />);

    expect(container.querySelectorAll('.agent-state')).toHaveLength(dots);
    expect(screen.getByText(status)).toBeInTheDocument();
  });
});
