import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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

  it('folds what Agentango told the agent about the others until the user opens it', () => {
    const tool = { kind: 'tool' as const, name: 'Other agents', detail: 'Agentango told this agent what the other agents do', description: '' };
    const output = '<agentango-activity>\n- Backend (Codex): working\n</agentango-activity>';
    render(<ol><TimelineItem entry={{ id: '1', type: 'activity', content: 'What the other agents do', tool, result: { status: 'completed', output, truncated: false } }} /></ol>);

    expect(screen.getByText('Other agents')).toBeInTheDocument();
    expect(screen.getByText(/Backend \(Codex\): working/)).not.toBeVisible();

    fireEvent.click(screen.getByText(tool.detail));

    expect(screen.getByText(/Backend \(Codex\): working/)).toBeVisible();
  });

  it('shows the images that the user sent with a message', () => {
    render(<ol><TimelineItem entry={{ id: '1', type: 'user', content: 'Look at this', attachments: [{ id: 'image-1', name: 'screen.png', url: '/api/v1/projects/p/attachments/image-1/', mediaType: 'image/png', size: 3 }] }} /></ol>);

    expect(screen.getByRole('img', { name: 'screen.png' })).toHaveAttribute('src', '/api/v1/projects/p/attachments/image-1/');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/api/v1/projects/p/attachments/image-1/');
    expect(screen.getByText('Look at this')).toBeInTheDocument();
  });

  it('shows only the images of a message without text', () => {
    const { container } = render(<ol><TimelineItem entry={{ id: '1', type: 'user', content: '', attachments: [{ id: 'image-1', name: 'screen.png', url: '/image-1', mediaType: 'image/png', size: 3 }] }} /></ol>);

    expect(screen.getByRole('img', { name: 'screen.png' })).toBeInTheDocument();
    expect(container.querySelector('p')).toBeNull();
  });

  it('shows a file that is not an image by its name and size, to download', () => {
    render(<ol><TimelineItem entry={{ id: '1', type: 'user', content: 'Read it', attachments: [{ id: 'file-1', name: 'build.log', url: '/file-1', mediaType: 'text/plain', size: 2048 }] }} /></ol>);

    const link = screen.getByRole('link', { name: /build\.log/ });
    expect(link).toHaveAttribute('href', '/file-1');
    expect(link).toHaveAttribute('download', 'build.log');
    expect(link).toHaveTextContent('2 KB');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('says which agent sent a message, so that it does not look like one of the user', () => {
    const { container } = render(<ol><TimelineItem entry={{ id: '1', type: 'user', content: 'Build the page.', received: { itemId: 'item-1', kind: 'handoff', senderName: 'Backend' } }} /></ol>);
    expect(screen.getByText('Handoff from Backend')).toBeInTheDocument();
    expect(container.querySelector('.is-user')).toBeNull();
  });

  it('shows what the sender was asked and answered, and only the result of a notice', () => {
    render(<ol>
      <TimelineItem entry={{ id: '1', type: 'user', content: 'Check the result.', received: { itemId: 'item-1', kind: 'review', senderName: 'Test', requestedBy: 'relationship', senderRequest: 'Now answer 3', senderResponse: '3' } }} />
      <TimelineItem entry={{ id: '2', type: 'user', content: 'Review completed the review item-1 of your last turn.\n\n3 is right.', received: { itemId: 'item-2', kind: 'message', senderName: 'Review', requestedBy: 'system', senderRequest: '', senderResponse: '' } }} />
    </ol>);
    expect(screen.getByText('Last turn of Test')).toBeInTheDocument();
    expect(screen.getByText('Now answer 3')).toBeInTheDocument();
    expect(screen.getByText('3 is right.')).toBeInTheDocument();
    expect(screen.queryByText(/item-1 of your last turn/)).not.toBeInTheDocument();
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

describe('A message that the agent has not received', () => {
  const queued: TimelineEntry = { id: 'm', type: 'user', content: 'Also check the tests', queue: { status: 'queued' } };

  it('can be edited or removed while it waits', () => {
    const onEdit = vi.fn();
    const onRemove = vi.fn();
    const { container } = render(<ol><TimelineItem entry={queued} onEdit={onEdit} onRemove={onRemove} /></ol>);

    expect(screen.getByText('Waiting for the agent to finish')).toBeInTheDocument();
    expect(container.querySelector('.is-queued')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(onRemove).toHaveBeenCalledWith(queued);
    expect(onEdit).toHaveBeenCalledWith(queued);
  });

  it('says why it was not sent, and can only go back to the composer', () => {
    const discarded: TimelineEntry = { ...queued, queue: { status: 'discarded', reason: 'stopped' } };
    render(<ol><TimelineItem entry={discarded} onEdit={vi.fn()} onRemove={vi.fn()} /></ol>);

    expect(screen.getByText('Not sent: you stopped the agent')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit and send' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('offers nothing where it cannot be changed, as in the history', () => {
    render(<ol><TimelineItem entry={queued} /></ol>);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a message on its way as sent, and says only that it is not confirmed after a while', () => {
    const entry: TimelineEntry = { id: 'sending:1', type: 'user', content: 'Fix it', sending: { commandId: '1', status: 'sending' } };
    const { rerender } = render(<ol><TimelineItem entry={entry} /></ol>);
    expect(screen.getByText('Fix it')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/Sending/)).not.toBeInTheDocument();

    rerender(<ol><TimelineItem entry={{ ...entry, sending: { commandId: '1', status: 'unconfirmed' } }} /></ol>);
    expect(screen.getByRole('status')).toHaveTextContent('Not confirmed yet');
    expect(screen.getByText('Fix it')).toBeInTheDocument();
  });
});
