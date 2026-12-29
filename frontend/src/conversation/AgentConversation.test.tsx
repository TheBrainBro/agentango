import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgentApi, fixtureAgents } from '../test/fixtures';
import type { AgentAction, AgentNode, AgentQuestion } from '../types/canvas';
import { AgentConversation } from './AgentConversation';
import type { AnswerDraft } from './answers';
import { AgentState } from './AgentState';

const agentWith = (events: string[]): AgentNode & { data: { actions: AgentAction[] } } => ({
  ...fixtureAgents[0],
  data: {
    ...fixtureAgents[0].data,
    events: events.map((content) => ({ id: content, type: 'activity' as const, content })),
    actions: [{ id: 'approval-1', kind: 'approval' as const, title: 'Allow Bash?', summary: 'Run tests', age: 'Now', resolvable: true }],
  },
});

const questionProps = { answerDrafts: {}, onAnswersChange: vi.fn(), onResolveQuestion: vi.fn() };

const conversation = (events: string[]) => (
  <AgentConversation api={fixtureAgentApi} agent={agentWith(events)} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />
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
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);
    const terminal = screen.getByLabelText('Requested action');

    expect(terminal).toHaveTextContent(command);
    expect(screen.getByText('List issues')).toBeInTheDocument();
    expect(terminal.compareDocumentPosition(screen.getByRole('button', { name: 'Approve' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('hides an approval as soon as it is answered', () => {
    const agent = agentWith([]);
    agent.data.actions = [{ ...agent.data.actions[0], applying: 'approved' }];
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);

    expect(screen.queryByRole('region', { name: 'Approval required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('approves at once every approval that waits, and only those', () => {
    const agent = agentWith([]);
    const [approval] = agent.data.actions;
    agent.data.actions = [approval, { ...approval, id: 'approval-2' }, { ...approval, id: 'approval-3', applying: 'rejected' }];
    const onResolveApproval = vi.fn();
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={onResolveApproval} {...questionProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Approve all (2)' }));
    expect(onResolveApproval.mock.calls).toEqual([['approval-1', 'approved'], ['approval-2', 'approved']]);
  });

  it('does not offer to approve all with only one approval', () => {
    render(conversation([]));
    expect(screen.queryByRole('button', { name: /Approve all/ })).not.toBeInTheDocument();
  });

  it('shows the reason of an approval once when there is nothing else to show', () => {
    const agent = agentWith([]);
    agent.data.actions = [{ ...agent.data.actions[0], summary: 'Codex wants to perform a file change. Fix the tests', tool: { kind: 'edit', name: '', detail: '', description: 'Fix the tests' } }];
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);

    expect(screen.getAllByText(/Fix the tests/)).toHaveLength(1);
  });

  it('shows the message of the user as a bubble, without a visible label', () => {
    const agent = agentWith([]);
    agent.data.events = [{ id: '1', type: 'user', content: 'Review the issues' }];
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);

    expect(screen.getByText('Review the issues').closest('li')).toHaveClass('is-user');
    expect(screen.getByText(/Your message/)).toHaveClass('sr-only');
  });

  it('shows that the agent is thinking only while it works', () => {
    const agent = agentWith(['First']);
    const show = (data: Partial<AgentNode['data']>) => (
      <AgentConversation api={fixtureAgentApi} agent={{ ...agent, data: { ...agent.data, actions: [], ...data } }} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />
    );
    const { rerender } = render(show({ status: 'Working', sessionStatus: 'running' }));
    expect(screen.getByText('Thinking…')).toBeInTheDocument();

    rerender(show({ status: 'Idle', sessionStatus: 'waiting_for_input' }));
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
  });
});

describe('Agent questions', () => {
  const options = (...labels: string[]) => labels.map((label) => ({ label, description: `About ${label}` }));
  const base: AgentQuestion = { question: 'Which base?', header: 'Base', options: options('develop', 'main'), multiSelect: false, allowOther: true, isSecret: false };
  const checks: AgentQuestion = { ...base, question: 'Which checks?', options: options('lint', 'tests', 'build'), multiSelect: true };

  function Asking({ questions, onResolve }: { questions: AgentQuestion[]; onResolve: () => void }) {
    const [answerDrafts, setAnswerDrafts] = useState<Record<string, AnswerDraft[]>>({});
    const agent = agentWith([]);
    agent.data.actions = [{ id: 'question-1', kind: 'question', title: '', summary: '', age: '', resolvable: true, questions }];
    return (
      <AgentConversation api={fixtureAgentApi}
        agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()}
        answerDrafts={answerDrafts}
        onAnswersChange={(id, drafts) => setAnswerDrafts((current) => ({ ...current, [id]: drafts }))}
        onResolveQuestion={onResolve}
      />
    );
  }

  it('sends every answer together: one option, several and a text of its own', async () => {
    const onResolve = vi.fn();
    render(<Asking questions={[base, checks]} onResolve={onResolve} />);
    const send = screen.getByRole('button', { name: 'Send answer' });

    fireEvent.click(screen.getByRole('radio', { name: /develop/ }));
    fireEvent.click(screen.getByRole('radio', { name: /main/ }));
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: /build/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /lint/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Other' }));
    expect(send).toBeDisabled();

    fireEvent.change(screen.getAllByRole('textbox', { name: 'Your own answer' })[1], { target: { value: ' types ' } });
    fireEvent.click(send);
    expect(onResolve).toHaveBeenCalledExactlyOnceWith('question-1', { resolution: 'answered', answers: [['main'], ['lint', 'build', 'types']] });
  });

  it('uses a written answer instead of the option that was chosen', async () => {
    const onResolve = vi.fn();
    render(<Asking questions={[base]} onResolve={onResolve} />);

    fireEvent.click(screen.getByRole('radio', { name: /develop/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own answer' }), { target: { value: 'staging' } });
    expect(screen.getByRole('radio', { name: /develop/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));

    await waitFor(() => expect(onResolve).toHaveBeenCalledWith('question-1', { resolution: 'answered', answers: [['staging']] }));
  });

  it('hides a question as soon as it is answered', () => {
    const agent = agentWith([]);
    agent.data.actions = [{ id: 'question-1', kind: 'question', title: 'Question', summary: '', age: 'now', questions: [base], applying: 'skipped' }];
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);

    expect(screen.queryByRole('form', { name: 'Question from the agent' })).not.toBeInTheDocument();
  });

  it('can be skipped, or answered in the composer', async () => {
    const onResolve = vi.fn();
    render(<Asking questions={[base]} onResolve={onResolve} />);
    expect(screen.getByPlaceholderText('Or answer in your own words...')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(onResolve).toHaveBeenCalledWith('question-1', { resolution: 'skipped' }));
  });

  it.each([
    [{ status: 'answered', answers: [['lint', 'types']] }, false, 'lint, types'],
    [{ status: 'answered', answers: [[]] }, true, 'Hidden answer'],
    [{ status: 'answered', response: 'Whatever is faster' }, false, 'Answered in your message'],
    [{ status: 'skipped' }, false, 'Skipped'],
    [{ status: 'cancelled' }, false, 'Not answered'],
  ] as const)('keeps how it ended in the timeline: %o', (outcome, isSecret, text) => {
    const agent = agentWith([]);
    const record = { ...outcome, answers: 'answers' in outcome ? outcome.answers.map((answer) => [...answer]) : undefined };
    agent.data.events = [{ id: '1', type: 'question', content: checks.question, question: { questions: [{ ...checks, isSecret }], ...record } }];
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} {...questionProps} />);

    expect(screen.getByText('Which checks?')).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe('Agent state dot', () => {
  it.each([['Working', 1], ['Blocked', 1], ['Idle', 0]] as const)('when the agent is %s, shows %i', (status, dots) => {
    const { container } = render(<AgentState data={{ ...fixtureAgents[0].data, status, sessionStatus: undefined }} />);

    expect(container.querySelectorAll('.agent-state')).toHaveLength(dots);
    expect(screen.getByText(status)).toBeInTheDocument();
  });
});

describe('Queued messages in the conversation', () => {
  it('shows the messages that wait below what the agent is doing', () => {
    const onQueuedMessage = vi.fn();
    const agent = agentWith(['Reading files']);
    agent.data = { ...agent.data, status: 'Working', sessionStatus: 'running', events: [{ id: 'later', type: 'user', content: 'Later', queue: { status: 'queued' } }, ...agent.data.events] };
    render(<AgentConversation api={fixtureAgentApi} agent={agent} draft="" attachments={[]} onAttachmentsChange={vi.fn()} models={[]} onDraftChange={vi.fn()} onPreferencesChange={vi.fn()} onSubmit={vi.fn()} onResolveApproval={vi.fn()} onQueuedMessage={onQueuedMessage} {...questionProps} />);

    const waiting = screen.getByRole('list', { name: 'Messages waiting for the agent' });
    expect(waiting).toHaveTextContent('Later');
    expect(screen.getByText('Reading files').compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onQueuedMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'later' }), 'remove');
  });
});
