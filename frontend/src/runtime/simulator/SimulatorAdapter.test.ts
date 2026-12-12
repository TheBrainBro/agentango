import { describe, expect, it } from 'vitest';

import { RuntimeError, type RuntimeEvent } from '../contract';
import { SimulatorAdapter } from './SimulatorAdapter';

function deterministicAdapter() {
  let id = 0;
  return new SimulatorAdapter({
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    id: () => `id-${++id}`,
  });
}

describe('SimulatorAdapter', () => {
  it('emits deterministic ordered events and resolves approvals', async () => {
    const adapter = deterministicAdapter();
    const events: RuntimeEvent[] = [];
    adapter.subscribe('project-a', (event) => events.push(event));
    const session = await adapter.start({ projectId: 'project-a', agentId: 'agent-a', provider: 'Codex', instruction: 'Begin' });

    await adapter.send({ projectId: 'project-a', agentId: 'agent-a', sessionId: session.id, commandId: 'command-1', instruction: 'Request approval for the change' });
    const approval = events.find((event) => event.type === 'approval.requested');
    expect(approval?.type).toBe('approval.requested');
    if (!approval || approval.type !== 'approval.requested') throw new Error('Expected approval event');

    await adapter.respondToApproval({ projectId: 'project-a', agentId: 'agent-a', sessionId: session.id, commandId: 'command-2', approvalId: approval.approvalId, resolution: 'approved' });

    expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));
    expect(events.every((event) => event.occurredAt === '2026-01-01T00:00:00.000Z')).toBe(true);
    expect(events.at(-2)).toMatchObject({ type: 'approval.resolved', resolution: 'approved' });
    expect(events.at(-1)).toMatchObject({ type: 'session.status_changed', status: 'running' });
  });

  it('rejects cross-project commands without leaking events', async () => {
    const adapter = deterministicAdapter();
    const otherProjectEvents: RuntimeEvent[] = [];
    adapter.subscribe('project-b', (event) => otherProjectEvents.push(event));
    const session = await adapter.start({ projectId: 'project-a', agentId: 'agent-a', provider: 'Claude', instruction: 'Begin' });

    await expect(adapter.send({ projectId: 'project-b', agentId: 'agent-a', sessionId: session.id, commandId: 'command-1', instruction: 'Leak' }))
      .rejects.toMatchObject<Partial<RuntimeError>>({ code: 'project_mismatch' });
    expect(otherProjectEvents).toEqual([]);
  });

  it('cancels idempotently and rejects later instructions', async () => {
    const adapter = deterministicAdapter();
    const events: RuntimeEvent[] = [];
    adapter.subscribe('project-a', (event) => events.push(event));
    const session = await adapter.start({ projectId: 'project-a', agentId: 'agent-a', provider: 'Codex', instruction: 'Begin' });
    const command = { projectId: 'project-a', agentId: 'agent-a', sessionId: session.id, commandId: 'command-1' };

    await adapter.cancel(command);
    await adapter.cancel(command);
    expect(events.filter((event) => event.type === 'session.cancelled')).toHaveLength(1);
    await expect(adapter.send({ ...command, instruction: 'Continue' })).rejects.toMatchObject({ code: 'invalid_state' });
  });
});
