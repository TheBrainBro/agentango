import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentangoApi } from '../api/client';
import type { ApiProvider, Template } from '../api/contracts';
import { fixtureAgents } from '../test/fixtures';
import type { Relationship } from '../types/coordination';
import { freeName, freePlace, groupFrom } from './group';
import { SaveTemplateDialog } from './SaveTemplateDialog';
import { TemplateDialog } from './TemplateDialog';

const [first, second] = fixtureAgents;
const arrow: Relationship = { id: 'r', projectId: 'p', kind: 'review', sourceId: first.id, targetId: second.id, instructions: 'Check it.', maxRounds: 3, paused: false, createdAt: '2026-12-14T10:00:00.000Z' };
const template: Template = {
  id: 'implement-review', name: 'Implement and review', description: 'Until it is right.', builtIn: true,
  agents: [{ key: 'dev', name: 'Developer', x: 0, y: 0 }, { key: 'review', name: 'Reviewer', x: 460, y: 0 }],
  relationships: [{ source: 'dev', target: 'review', kind: 'review', instructions: 'Check it.', maxRounds: 3 }],
};
const provider = (name: string) => ({ name, available: true, authenticated: true, configuration: { models: [] } }) as unknown as ApiProvider;

describe('groups', () => {
  it('finds a free name', () => {
    expect(freeName('Reviewer', ['Developer'])).toBe('Reviewer');
    expect(freeName('Reviewer', ['reviewer', 'Reviewer 2'])).toBe('Reviewer 3');
  });

  it('goes under the agents that are already there', () => {
    expect(freePlace([{ x: 100, y: 50 }], { x: 0, y: 0 }, [{ x: 0, y: 0 }])).toEqual({ x: 100, y: 290 });
  });

  it('keeps only the arrows between the chosen agents', () => {
    const group = groupFrom([first, second], [arrow, { ...arrow, id: 'other', targetId: 'elsewhere' }]);
    expect(group.relationships).toEqual([{ source: first.id, target: second.id, kind: 'review', instructions: 'Check it.', maxRounds: 3 }]);
    expect(Math.min(...group.agents.map((agent) => agent.x))).toBe(0);
  });
});

describe('template dialogs', () => {
  it('creates the group with free names and the chosen providers', async () => {
    const onCreate = vi.fn();
    const api = { templates: () => Promise.resolve([template]) } as unknown as AgentangoApi;
    render(<TemplateDialog api={api} projects={[{ id: 'p', name: 'Alpha', repositories: [{ id: 'repo', name: 'alpha' }], agentNames: ['Developer'] }]} initialProject="p" providers={[provider('Claude Code'), provider('Codex')]} defaultApprovals="auto_review" submitting={false} error={null} onCreate={onCreate} onCancel={vi.fn()} />);

    expect(await screen.findByDisplayValue('Developer 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Provider of Reviewer'), { target: { value: 'Codex' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create 2 agents' }));

    const [projectId, repositoryId, group] = onCreate.mock.calls[0];
    expect([projectId, repositoryId]).toEqual(['p', 'repo']);
    expect(group.agents.map(({ name, provider: chosen }: { name: string; provider: string }) => [name, chosen])).toEqual([['Developer 2', 'Claude Code'], ['Reviewer', 'Codex']]);
    // The template has no approvals of its own.
    expect(group.agents.map((agent: { approvalMode: string }) => agent.approvalMode)).toEqual(['auto_review', 'auto_review']);
    expect(group.relationships).toEqual(template.relationships);
  });

  it('saves the selected agents with the arrows between them', async () => {
    const saveTemplate = vi.fn().mockResolvedValue({});
    const onSaved = vi.fn();
    render(<SaveTemplateDialog api={{ saveTemplate } as unknown as AgentangoApi} agents={[first, second]} relationships={[arrow]} onSaved={onSaved} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My pair' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('My pair'));
    expect(saveTemplate.mock.calls[0][0].agents.map((agent: { key: string }) => agent.key).sort()).toEqual([first.id, second.id].sort());
    expect(saveTemplate.mock.calls[0][0].relationships).toHaveLength(1);
  });
});
