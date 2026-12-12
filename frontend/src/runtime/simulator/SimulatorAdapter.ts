import {
  RuntimeError,
  type AgentRuntimeAdapter,
  type ApprovalResponseInput,
  type ProviderCapabilities,
  type RuntimeEvent,
  type RuntimeEventListener,
  type RuntimeSession,
  type SendInstructionInput,
  type SessionCommandInput,
  type StartSessionInput,
  type Unsubscribe,
} from '../contract';

type SimulatorDependencies = {
  now: () => Date;
  id: () => string;
};

const capabilities: ProviderCapabilities = {
  start: 'supported',
  resume: 'supported',
  send: 'supported',
  cancel: 'supported',
  approvals: 'supported',
  messages: 'supported',
  artifacts: 'unsupported',
  usage: 'unsupported',
  externalSessions: 'unsupported',
};

const defaultDependencies: SimulatorDependencies = {
  now: () => new Date(),
  id: () => crypto.randomUUID(),
};

export class SimulatorAdapter implements AgentRuntimeAdapter {
  readonly provider = 'Simulator';
  readonly origin = 'simulated' as const;
  private sessions = new Map<string, RuntimeSession>();
  private sequences = new Map<string, number>();
  private listeners = new Map<string, Set<RuntimeEventListener>>();
  private approvals = new Map<string, { sessionId: string; projectId: string }>();

  constructor(private dependencies: SimulatorDependencies = defaultDependencies) {}

  getCapabilities(): ProviderCapabilities {
    return capabilities;
  }

  subscribe(projectId: string, listener: RuntimeEventListener): Unsubscribe {
    const listeners = this.listeners.get(projectId) ?? new Set();
    listeners.add(listener);
    this.listeners.set(projectId, listeners);
    return () => listeners.delete(listener);
  }

  async start(input: StartSessionInput): Promise<RuntimeSession> {
    const session: RuntimeSession = {
      id: this.dependencies.id(),
      projectId: input.projectId,
      agentId: input.agentId,
      provider: input.provider,
      status: 'running',
      origin: 'simulated',
    };
    this.sessions.set(session.id, session);
    this.emit(session, { type: 'session.started', provider: input.provider });
    this.emit(session, { type: 'session.status_changed', status: 'running' });
    this.emit(session, { type: 'message.created', role: 'user', content: input.instruction, commandId: 'initial' });
    this.emit(session, { type: 'activity.reported', summary: 'Simulated session initialized' });
    return session;
  }

  async resume(input: SessionCommandInput): Promise<RuntimeSession> {
    const session = this.requireSession(input);
    this.emit(session, { type: 'session.resumed' });
    this.setStatus(session, 'running');
    return session;
  }

  async send(input: SendInstructionInput): Promise<void> {
    const session = this.requireSession(input);
    if (['cancelling', 'cancelled', 'completed', 'failed'].includes(session.status)) {
      throw new RuntimeError('invalid_state', 'This session cannot accept instructions.', false);
    }
    this.emit(session, { type: 'message.created', role: 'user', content: input.instruction, commandId: input.commandId });
    this.setStatus(session, 'running');
    this.emit(session, { type: 'activity.reported', summary: `Processing instruction: ${input.instruction}` });
    if (input.instruction.toLowerCase().includes('approval')) {
      const approvalId = this.dependencies.id();
      this.approvals.set(approvalId, { sessionId: session.id, projectId: session.projectId });
      this.emit(session, { type: 'approval.requested', approvalId, title: 'Approval required', summary: input.instruction });
      this.setStatus(session, 'waiting_for_approval');
    }
  }

  async cancel(input: SessionCommandInput): Promise<void> {
    const session = this.requireSession(input);
    if (session.status === 'cancelled') return;
    if (['completed', 'failed'].includes(session.status)) {
      throw new RuntimeError('invalid_state', 'This session has already finished.', false);
    }
    this.setStatus(session, 'cancelling');
    this.setStatus(session, 'cancelled');
    this.emit(session, { type: 'session.cancelled' });
  }

  async respondToApproval(input: ApprovalResponseInput): Promise<void> {
    const session = this.requireSession(input);
    const approval = this.approvals.get(input.approvalId);
    if (!approval || approval.sessionId !== session.id || approval.projectId !== input.projectId) {
      throw new RuntimeError('approval_not_found', 'The approval is unavailable for this session.', false);
    }
    this.approvals.delete(input.approvalId);
    this.emit(session, { type: 'approval.resolved', approvalId: input.approvalId, resolution: input.resolution });
    this.setStatus(session, input.resolution === 'approved' ? 'running' : 'waiting_for_input');
  }

  async dispose(): Promise<void> {
    this.listeners.clear();
    this.sessions.clear();
    this.approvals.clear();
  }

  private requireSession(input: SessionCommandInput): RuntimeSession {
    const session = this.sessions.get(input.sessionId);
    if (!session) throw new RuntimeError('session_not_found', 'The session was not found.', false);
    if (session.projectId !== input.projectId || session.agentId !== input.agentId) {
      throw new RuntimeError('project_mismatch', 'The session does not belong to this project and agent.', false);
    }
    return session;
  }

  private setStatus(session: RuntimeSession, status: RuntimeSession['status']): void {
    session.status = status;
    this.emit(session, { type: 'session.status_changed', status });
  }

  private emit(session: RuntimeSession, payload: RuntimeEventPayload): void {
    const sequence = (this.sequences.get(session.id) ?? 0) + 1;
    this.sequences.set(session.id, sequence);
    const event = {
      schemaVersion: 1,
      eventId: this.dependencies.id(),
      sequence,
      projectSequence: sequence,
      occurredAt: this.dependencies.now().toISOString(),
      projectId: session.projectId,
      agentId: session.agentId,
      sessionId: session.id,
      origin: 'simulated',
      ...payload,
    } as RuntimeEvent;
    this.listeners.get(session.projectId)?.forEach((listener) => listener(event));
  }
}

type RuntimeEventPayload = RuntimeEvent extends infer Event
  ? Event extends RuntimeEvent
    ? Omit<Event, 'schemaVersion' | 'eventId' | 'sequence' | 'projectSequence' | 'occurredAt' | 'projectId' | 'agentId' | 'sessionId' | 'origin'>
    : never
  : never;
