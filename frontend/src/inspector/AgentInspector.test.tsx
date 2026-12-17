import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureAgentApi as agentApi } from '../test/fixtures';
import type { AgentData } from '../types/canvas';
import { AgentInspector } from './AgentInspector';

function renderInspector(data: Partial<AgentData>, overrides: { onRename?: (agentId: string, name: string) => Promise<void> } = {}) {
  const handlers = { onClose: vi.fn(), onStop: vi.fn(), onNewConversation: vi.fn(), api: agentApi, onContinueConversation: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onRename: vi.fn<(agentId: string, name: string) => Promise<void>>().mockResolvedValue(undefined) };
  render(
    <AgentInspector
      agent={{ ...fixtureAgents[1], data: { ...fixtureAgents[1].data, sessionId: 'session-1', ...data } }}
      coordination={{ items: [], claims: [], relationships: [], agents: new Map(), onItemAction: vi.fn(), onReleaseClaim: vi.fn(), onClaimIssue: vi.fn() }}
      promotions={[]}
      onPromotionChange={vi.fn()}
      docked={false}
      models={[]}
      session={{ activeTab: 'Activity', instructionDraft: '', attachmentDraft: [], answerDrafts: {} }}
      onAction={vi.fn()}
      onInstruction={vi.fn()}
      onPreferencesChange={vi.fn()} onTaskConversationsChange={vi.fn()} onRestoreWorkspace={vi.fn()}
      onOpenFocus={vi.fn()}
      onResolveApproval={vi.fn()}
      onResolveQuestion={vi.fn()} onQueuedMessage={vi.fn()}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

describe('agent inspector actions', () => {
  it('starts a new conversation, archives and deletes an idle agent', () => {
    const handlers = renderInspector({ status: 'Idle', sessionStatus: 'waiting_for_input' });
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
    for (const [name, handler] of [['New conversation', handlers.onNewConversation], ['Archive', handlers.onArchive], ['Delete', handlers.onDelete]] as const) {
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name }));
      expect(handler).toHaveBeenCalledWith('agent-review');
    }
  });

  it('only lets a working agent be stopped', () => {
    const handlers = renderInspector({ status: 'Working', sessionStatus: 'running' });
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(handlers.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(handlers.onStop).toHaveBeenCalledWith('agent-review');
  });

  it('closes its menu with Escape and stays open', () => {
    const handlers = renderInspector({ status: 'Idle', sessionStatus: 'completed' });
    openMenu();
    expect(screen.queryByRole('menuitem', { name: 'New conversation' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Archive' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it('shows how full the context is', () => {
    renderInspector({ provider: 'Codex', status: 'Idle', sessionStatus: 'waiting_for_input', contextUsage: { usedTokens: 15_594, maxTokens: 258_400, percentage: 6 } });
    expect(screen.getByText('Context 6%')).toHaveAccessibleDescription('15,594 of 258,400 tokens, after the last turn.');
    expect(screen.getByTestId('context-ring')).toHaveClass('is-low');
  });

  it('fills the context ring and turns it red when the context is almost full', () => {
    renderInspector({ provider: 'Codex', status: 'Idle', sessionStatus: 'waiting_for_input', contextUsage: { usedTokens: 180_000, maxTokens: 200_000, percentage: 90 } });
    const ring = screen.getByTestId('context-ring');
    const fill = ring.querySelector('.context-ring-fill');
    const length = Number(fill?.getAttribute('stroke-dasharray'));

    expect(ring).toHaveClass('is-high');
    expect(Number(fill?.getAttribute('stroke-dashoffset'))).toBeCloseTo(length * 0.1);
  });

  it('shows a context that the provider did not report as unavailable', () => {
    renderInspector({ provider: 'Codex', status: 'Idle', sessionStatus: 'waiting_for_input', contextUsage: { usedTokens: null, maxTokens: null, percentage: null } });
    expect(screen.getByText('Context unavailable')).toHaveAccessibleDescription('Codex did not say how full the context is.');
    expect(screen.getByTestId('context-ring')).toHaveClass('is-unknown');
    expect(screen.getByTestId('context-ring').querySelector('.context-ring-fill')).toBeNull();
  });

  it('renames the agent from its menu, while it works too', async () => {
    const handlers = renderInspector({ status: 'Working', sessionStatus: 'running' });
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: 'Agent name' });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: '  Dev 2  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(handlers.onRename).toHaveBeenCalledWith('agent-review', 'Dev 2');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Agent name' })).not.toBeInTheDocument());
  });

  it('cancels a rename with Escape, and keeps the inspector open', () => {
    const handlers = renderInspector({ status: 'Idle', sessionStatus: 'completed' });
    expect(screen.getByRole('dialog')).toHaveAccessibleName(fixtureAgents[1].data.name);
    fireEvent.click(screen.getByRole('button', { name: fixtureAgents[1].data.name }));
    const field = screen.getByRole('textbox', { name: 'Agent name' });
    fireEvent.change(field, { target: { value: 'Something else' } });
    fireEvent.keyDown(field, { key: 'Escape' });

    expect(screen.queryByRole('textbox', { name: 'Agent name' })).not.toBeInTheDocument();
    expect(handlers.onRename).not.toHaveBeenCalled();
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it('keeps the field open with the reason when the name is taken', async () => {
    const onRename = vi.fn().mockRejectedValue(new Error('Another agent in this project is called Reviewer.'));
    renderInspector({ status: 'Idle', sessionStatus: 'completed' }, { onRename });
    fireEvent.click(screen.getByRole('button', { name: fixtureAgents[1].data.name }));
    const field = screen.getByRole('textbox', { name: 'Agent name' });
    fireEvent.change(field, { target: { value: 'Reviewer' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(await screen.findByRole('alert')).toHaveTextContent('Another agent in this project is called Reviewer.');
    expect(screen.getByRole('textbox', { name: 'Agent name' })).toHaveValue('Reviewer');
  });
});
