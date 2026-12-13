import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { AgentConversation } from './AgentConversation';

const agentWith = (events: string[]) => ({
  ...fixtureAgents[0],
  data: {
    ...fixtureAgents[0].data,
    events,
    actions: [{ id: 'approval-1', kind: 'approval' as const, title: 'Allow Bash?', summary: 'Run tests', age: 'Now', resolvable: true }],
  },
});

const conversation = (events: string[]) => (
  <AgentConversation agent={agentWith(events)} draft="" onDraftChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} />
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
});
