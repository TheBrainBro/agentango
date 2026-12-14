import type { AgentQuestion, ToolCall, ToolResult } from '../types/canvas';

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
  | 'queued'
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
  | (EventBase & { type: 'activity.reported'; summary: string; tool?: ToolCall; callId?: string; output?: string; truncated?: boolean })
  | (EventBase & { type: 'tool.completed'; callId: string } & ToolResult)
  | (EventBase & { type: 'approval.requested'; approvalId: string; title: string; summary: string; tool?: ToolCall })
  | (EventBase & { type: 'approval.resolved'; approvalId: string; resolution: 'approved' | 'rejected' })
  | (EventBase & { type: 'question.requested'; questionId: string; questions: AgentQuestion[] })
  | (EventBase & { type: 'question.resolved'; questionId: string; resolution: 'answered' | 'skipped'; answers?: string[][]; response?: string })
  | (EventBase & { type: 'session.cancelled' })
  | (EventBase & { type: 'session.completed' })
  | (EventBase & { type: 'session.failed'; code: string; message: string; recoverable: boolean })
  | (EventBase & { type: 'usage.reported'; usage: Record<string, number>; estimatedCostUsd: number | null })
  | (EventBase & { type: 'rate_limit.reported'; status: string; rateLimitType: string | null; resetsAt: number | null; utilization: number | null });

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

export type QuestionResponseInput = SessionCommandInput & { questionId: string } & (
  | { resolution: 'answered'; answers: string[][] }
  | { resolution: 'skipped' }
);

export type Unsubscribe = () => void;
export type RuntimeEventListener = (event: RuntimeEvent) => void;

export interface AgentRuntimeAdapter {
  readonly provider: string;
  readonly origin: DataOrigin;
  getCapabilities(): ProviderCapabilities;
  subscribe(projectIds: string[], listener: RuntimeEventListener): Unsubscribe;
  start(input: StartSessionInput): Promise<RuntimeSession>;
  resume(input: SessionCommandInput): Promise<RuntimeSession>;
  send(input: SendInstructionInput): Promise<void>;
  /** Ends what the agent is doing and keeps the conversation. */
  stop(input: Pick<SessionCommandInput, 'projectId' | 'sessionId'>): Promise<void>;
  /** Ends the conversation. */
  cancel(input: SessionCommandInput): Promise<void>;
  respondToApproval(input: ApprovalResponseInput): Promise<void>;
  respondToQuestion(input: QuestionResponseInput): Promise<void>;
}
