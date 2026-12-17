import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureAgentApi as agentApi } from '../test/fixtures';
import { FocusView } from './FocusView';

describe('Focus view', () => {
  it('keeps agent details inline without duplicating the composer', () => {
    const agent = {
      ...fixtureAgents[3],
      data: { ...fixtureAgents[3].data, events: [] },
    };

    render(
      <FocusView
        agent={agent}
        highlightedActionId={null} models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()}
        session={{ activeTab: 'Activity', instructionDraft: '', attachmentDraft: [], answerDrafts: {} }}
        onCreateAgent={vi.fn()}
        onAction={vi.fn()}
        onInstruction={vi.fn()}
        onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /details/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Model/ })).toHaveLength(1);
    expect(screen.getByText('No activity yet.')).toBeInTheDocument();
    expect(screen.getAllByText('What should this agent do next?')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /archive/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /delete/i })).toBeEnabled();
  });

  it('lets a failed agent start a new task, be archived or be deleted', () => {
    const agent = {
      ...fixtureAgents[3],
      data: { ...fixtureAgents[3].data, status: 'Blocked' as const, sessionId: 'session-1', sessionStatus: 'failed' as const },
    };
    render(<FocusView agent={agent} highlightedActionId={null} models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()} session={{ activeTab: 'Activity', instructionDraft: 'Try again', attachmentDraft: [], answerDrafts: {} }} onCreateAgent={vi.fn()} onAction={vi.fn()} onInstruction={vi.fn()} onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()} onArchive={vi.fn()} onDelete={vi.fn()} onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()} />);

    expect(screen.getByRole('button', { name: /start task/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /archive/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /delete/i })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /stop|new conversation/i })).not.toBeInTheDocument();
  });

  it('uses the shared empty-state spacing', () => {
    const { container } = render(
      <FocusView
        highlightedActionId={null} models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()}
        onCreateAgent={vi.fn()}
        onAction={vi.fn()}
        onInstruction={vi.fn()}
        onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'No agents in this project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create agent/i }).parentElement).toBe(container.querySelector('.mode-empty > div'));
  });

  it('shows pending approvals next to the conversation controls', () => {
    const agent = {
      ...fixtureAgents[3],
      data: { ...fixtureAgents[3].data, actions: [{ id: 'approval-1', kind: 'approval' as const, title: 'Allow command?', summary: 'Run tests', age: 'Now', resolvable: true }] },
    };
    render(<FocusView agent={agent} highlightedActionId="approval-1" models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()} session={{ activeTab: 'Activity', instructionDraft: '', attachmentDraft: [], answerDrafts: {} }} onCreateAgent={vi.fn()} onAction={vi.fn()} onInstruction={vi.fn()} onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()} onArchive={vi.fn()} onDelete={vi.fn()} onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()} />);

    expect(screen.getByRole('region', { name: 'Approval required' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it.each([
    ['running', ['Stop'], true],
    ['waiting_for_approval', ['Stop'], true],
    ['waiting_for_input', ['New conversation'], false],
    ['disconnected', ['New conversation'], false],
    ['cancelled', [], false],
  ] as const)('offers what makes sense when the session is %s', (sessionStatus, actions, busy) => {
    const agent = { ...fixtureAgents[3], data: { ...fixtureAgents[3].data, sessionId: 'session-1', sessionStatus } };
    render(<FocusView agent={agent} highlightedActionId={null} models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()} session={{ activeTab: 'Activity', instructionDraft: '', attachmentDraft: [], answerDrafts: {} }} onCreateAgent={vi.fn()} onAction={vi.fn()} onInstruction={vi.fn()} onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()} onArchive={vi.fn()} onDelete={vi.fn()} onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()} />);

    expect(screen.queryAllByRole('button', { name: /^(stop|new conversation)$/i }).map((button) => button.textContent?.trim())).toEqual(actions);
    expect(screen.getByRole('button', { name: /archive/i }).hasAttribute('disabled')).toBe(busy);
    expect(screen.getByRole('button', { name: /delete/i }).hasAttribute('disabled')).toBe(busy);
  });

  it('warns when the context of the conversation is almost full', () => {
    const agent = {
      ...fixtureAgents[3],
      data: { ...fixtureAgents[3].data, provider: 'Claude Code' as const, status: 'Idle' as const, sessionId: 'session-1', sessionStatus: 'waiting_for_input' as const, contextUsage: { usedTokens: 170_000, maxTokens: 200_000, percentage: 85 } },
    };

    render(
      <FocusView
        agent={agent}
        highlightedActionId={null} models={[]} onPreferencesChange={vi.fn()} onRename={vi.fn()} onRestoreWorkspace={vi.fn()}
        session={{ activeTab: 'Activity', instructionDraft: '', attachmentDraft: [], answerDrafts: {} }}
        onCreateAgent={vi.fn()} onAction={vi.fn()} onInstruction={vi.fn()}
        onStop={vi.fn()} onNewConversation={vi.fn()} api={agentApi} onContinueConversation={vi.fn()}
        onArchive={vi.fn()} onDelete={vi.fn()}
        onResolveApproval={vi.fn()} onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()}
      />,
    );

    // One line. The tokens and the advice are read with it, and show when it has the focus.
    const label = screen.getByText('Context 85%, almost full');
    expect(label).toHaveAccessibleDescription('170,000 of 200,000 tokens, after the last turn. Start a new conversation, or send /compact to summarize this one.');
    expect(screen.queryByText('Start a new conversation, or send /compact to summarize this one.')).not.toBeInTheDocument();
    label.focus();
    expect(label).toHaveFocus();
    expect(screen.getByRole('tooltip')).toHaveTextContent('/compact');
  });
});
