import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { TimelineEntry, ToolKind, ToolResult } from '../types/canvas';
import { TimelineItem } from './TimelineItem';

const show = (kind: ToolKind, result?: ToolResult, detail = 'ls') => {
  const entry: TimelineEntry = { id: '1', type: 'activity', content: 'Summary', tool: { kind, name: '', detail, description: '' }, result };
  return render(<ol><TimelineItem entry={entry} /></ol>);
};

describe('Timeline item', () => {
  it('opens a tool call to show its result', () => {
    show('command', { status: 'completed', output: 'a.txt', truncated: false });
    expect(screen.getByText('a.txt')).not.toBeVisible();

    fireEvent.click(screen.getByText('ls'));

    expect(screen.getByText('a.txt')).toBeVisible();
    expect(screen.queryByText(/Too long/)).not.toBeInTheDocument();
  });

  it('says which agent sent a message, so that it does not look like one of the user', () => {
    const { container } = render(<ol><TimelineItem entry={{ id: '1', type: 'user', content: 'Build the page.', received: { itemId: 'item-1', kind: 'handoff', senderName: 'Backend' } }} /></ol>);
    expect(screen.getByText('Handoff from Backend')).toBeInTheDocument();
    expect(container.querySelector('.is-user')).toBeNull();
  });

  it('says when a call failed or was rejected without opening it', () => {
    show('command', { status: 'failed', output: 'Exit code 1', truncated: false });
    expect(screen.getByText(/Failed/)).toBeVisible();

    show('command', { status: 'rejected', output: '', truncated: false });
    expect(screen.getByText(/Rejected/)).toBeVisible();
  });

  it('says when the result is cut, empty or not stored', () => {
    show('command', { status: 'completed', output: 'start … end', truncated: true });
    expect(screen.getByText(/Too long/)).toBeInTheDocument();

    show('command', { status: 'completed', output: '', truncated: false });
    expect(screen.getByText('No output.')).toBeInTheDocument();

    show('read', { status: 'completed', output: '', truncated: false });
    expect(screen.getByText('Agentango does not keep the content of files.')).toBeInTheDocument();
  });

  it('shows the result of a call without a detail, and nothing more while it runs', () => {
    show('edit', { status: 'failed', output: '', truncated: false }, '');
    expect(screen.getByText('It failed without saying why.')).toBeInTheDocument();

    const { container } = show('command');
    expect(container.querySelector('pre, p')).toBeNull();
  });

  it('shows the reasoning collapsed', () => {
    const { container } = show('reasoning', { status: 'completed', output: 'I look at the tests first.', truncated: false }, '');

    expect(container.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.getAllByText('I look at the tests first.')).toHaveLength(1);
  });
});
