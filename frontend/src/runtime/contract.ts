export type DataOrigin = 'live' | 'simulated' | 'unavailable';

export type CapabilitySupport = 'supported' | 'unsupported' | 'unknown';

export type ProviderCapabilities = {
  start: CapabilitySupport;
  resume: CapabilitySupport;
  send: CapabilitySupport;
  cancel: CapabilitySupport;
  approvals: CapabilitySupport;
  messages: CapabilitySupport;
  artifacts: CapabilitySupport;
  usage: CapabilitySupport;
  externalSessions: CapabilitySupport;
};

export type RuntimeStatus =
  | 'starting'
  | 'running'
  | 'waiting_for_input'
  | 'waiting_for_approval'
  | 'cancelling'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'disconnected';

export type RuntimeSession = {
  id: string;
  projectId: string;
  agentId: string;
  provider: string;
  status: RuntimeStatus;
  origin: DataOrigin;
};

type EventBase = {
  schemaVersion: 1;
  eventId: string;
  sequence: number;
  projectSequence: number;
  occurredAt: string;
  projectId: string;
  agentId: string;
  sessionId: string;
  origin: DataOrigin;
};

export type RuntimeEvent =
  | (EventBase & { type: 'session.started'; provider: string })
  | (EventBase & { type: 'session.resumed' })
  | (EventBase & { type: 'session.status_changed'; status: RuntimeStatus })
  | (EventBase & { type: 'message.created'; role: 'user' | 'assistant' | 'system'; content: string; commandId: string })
  | (EventBase & { type: 'activity.reported'; summary: string })
  | (EventBase & { type: 'approval.requested'; approvalId: string; title: string; summary: string })
  | (EventBase & { type: 'approval.resolved'; approvalId: string; resolution: 'approved' | 'rejected' })
  | (EventBase & { type: 'session.cancelled' })
  | (EventBase & { type: 'session.completed' })
  | (EventBase & { type: 'session.failed'; code: string; message: string; recoverable: boolean })
  | (EventBase & { type: 'usage.reported'; usage: Record<string, number>; estimatedCostUsd: number | null })
  | (EventBase & { type: 'rate_limit.reported'; status: string; rateLimitType: string | null; resetsAt: number | null; utilization: number | null });

export type RuntimeErrorCode =
  | 'unsupported_capability'
  | 'invalid_state'
  | 'session_not_found'
  | 'project_mismatch'
  | 'approval_not_found'
  | 'command_rejected'
  | 'cancelled'
  | 'provider_unavailable'
  | 'provider_failure';

export class RuntimeError extends Error {
  constructor(public code: RuntimeErrorCode, message: string, public recoverable: boolean) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export type StartSessionInput = {
  projectId: string;
  agentId: string;
  provider: string;
  instruction: string;
};

export type SessionCommandInput = {
  projectId: string;
  agentId: string;
  sessionId: string;
  commandId: string;
};

export type SendInstructionInput = SessionCommandInput & { instruction: string };
export type ApprovalResponseInput = SessionCommandInput & {
  approvalId: string;
  resolution: 'approved' | 'rejected';
};

export type Unsubscribe = () => void;
export type RuntimeEventListener = (event: RuntimeEvent) => void;

export interface AgentRuntimeAdapter {
  readonly provider: string;
  readonly origin: DataOrigin;
  getCapabilities(): ProviderCapabilities;
  subscribe(projectId: string, listener: RuntimeEventListener): Unsubscribe;
  start(input: StartSessionInput): Promise<RuntimeSession>;
  resume(input: SessionCommandInput): Promise<RuntimeSession>;
  send(input: SendInstructionInput): Promise<void>;
  cancel(input: SessionCommandInput): Promise<void>;
  respondToApproval(input: ApprovalResponseInput): Promise<void>;
  dispose(): Promise<void>;
}
