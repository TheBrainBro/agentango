import type { KnowledgeDraft, PromotionStatus, TokenCounts, TurnOutcome } from '../api/contracts';
import type { AgentQuestion, ToolCall, ToolResult } from '../types/canvas';
import type { CoordinationItem, CoordinationKind, CoordinationStatus } from '../types/coordination';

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

/** How full the context of a conversation is, after its last turn. Compacting it makes it smaller.
 * Every field is null when the provider did not say. */
export type ContextUsage =
  | { usedTokens: number; maxTokens: number; percentage: number }
  | { usedTokens: null; maxTokens: null; percentage: null };

/** An image that the user sent with a message. */
export type MessageAttachment = { id: string; name: string; mediaType: string; size: number };

/** Why the agent never received a message that waited for its turn. */
export type DiscardReason = 'stopped' | 'failed' | 'cancelled' | 'restarted';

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
  /** When the backend sent it, only with `AGENTANGO_TIMING=1`. */
  sentAt?: string;
};

export type RuntimeEvent =
  | (EventBase & { type: 'session.started'; provider: string })
  | (EventBase & { type: 'session.resumed' })
  | (EventBase & { type: 'session.status_changed'; status: RuntimeStatus })
  // `queued`: the user sent it while the agent worked, and it waits for its turn.
  | (EventBase & { type: 'message.created'; role: 'user' | 'assistant' | 'system'; content: string; commandId: string; coordination?: ReceivedItem; attachments?: MessageAttachment[]; queued?: boolean })
  // What happened to a queued message. `messageEventId` is its `message.created` event.
  | (EventBase & { type: 'message.status_changed'; messageEventId: string } & ({ status: 'delivered' | 'withdrawn' } | { status: 'discarded'; reason: DiscardReason }))
  | (EventBase & { type: 'activity.reported'; summary: string; tool?: ToolCall; callId?: string; output?: string; truncated?: boolean })
  | (EventBase & { type: 'tool.completed'; callId: string } & ToolResult)
  | (EventBase & { type: 'approval.requested'; approvalId: string; title: string; summary: string; tool?: ToolCall })
  | (EventBase & { type: 'approval.resolved'; approvalId: string; resolution: 'approved' | 'rejected' })
  | (EventBase & { type: 'question.requested'; questionId: string; questions: AgentQuestion[] })
  | (EventBase & { type: 'question.resolved'; questionId: string; resolution: 'answered' | 'skipped'; answers?: string[][]; response?: string })
  | (EventBase & { type: 'session.cancelled' })
  | (EventBase & { type: 'session.completed' })
  | (EventBase & { type: 'session.failed'; code: string; message: string; recoverable: boolean })
  // Events from before each turn had its own usage only have `usage` and `estimatedCostUsd`, the total of the conversation.
  | (EventBase & { type: 'usage.reported'; tokens?: TokenCounts; estimatedTurnCostUsd?: number | null; outcome?: TurnOutcome; providerUsage?: Record<string, unknown>; usage?: Record<string, unknown>; estimatedCostUsd?: number | null })
  | (EventBase & { type: 'context.reported' } & ContextUsage)
  | (EventBase & { type: 'rate_limit.reported'; status: string; rateLimitType: string | null; resetsAt: number | null; utilization: number | null; windowMinutes?: number | null; limitName?: string | null });

/** What another agent sent, when its agent receives it. The user did not write that message. */
/** What another agent sent. The rest of the fields come with the ones sent after relationships. */
export type ReceivedItem = { itemId: string; kind: CoordinationKind; senderName: string } & Partial<Pick<CoordinationItem, 'requestedBy' | 'senderRequest' | 'senderResponse'>>;

/** The events of the coordination between agents belong to no conversation. */
type CoordinationEventBase = Omit<EventBase, 'sessionId' | 'sequence'> & { sessionId: null; sequence: null };

export type CoordinationEvent =
  // `agentId` is the agent that sends it.
  | (CoordinationEventBase & { type: 'coordination.created'; itemId: string } & Pick<CoordinationItem, 'kind' | 'recipientId' | 'requestedBy' | 'content' | 'artifacts' | 'uncommittedChanges' | 'status'> & Partial<Pick<CoordinationItem, 'senderRequest' | 'senderResponse' | 'relationshipId'>> & { chain?: string | null })
  | (CoordinationEventBase & { type: 'coordination.status_changed'; itemId: string; previousStatus: CoordinationStatus; status: CoordinationStatus; by: 'user' | 'agent' | 'system'; note: string })
  | (CoordinationEventBase & { type: 'artifact.published'; artifactId: string })
  | (CoordinationEventBase & { type: 'task.claimed'; claimId: string; repositoryId: string; issue: number; title?: string; url?: string; by?: 'user' | 'agent' })
  | (CoordinationEventBase & { type: 'task.released'; claimId: string; issue: number })
  // What the agent says that it does, for its conversation `conversationId`. Empty clears it.
  | (CoordinationEventBase & { type: 'agent.focus_changed'; focus: string; conversationId: string | null })
  // What changed of the pull request of the branch of an agent, the last time that someone looked.
  | (CoordinationEventBase & { type: 'github.pull_request.changed'; repositoryId: string; number: number; title: string; url: string; state: 'open' | 'merged' | 'closed'; previousState: 'open' | 'merged' | 'closed' | null; draft: boolean; baseBranch: string; headBranch: string; headSha: string })
  // The worktree of the agent went back to its base, or a new conversation kept it, and why.
  | (CoordinationEventBase & { type: 'workspace.changed'; branch: string | null; keptReason: string | null })
  | (CoordinationEventBase & { type: 'github.checks.changed'; repositoryId: string; number: number; headSha: string; state: 'passing' | 'failing' | 'pending' | 'none'; previousState: 'passing' | 'failing' | 'pending' | 'none'; failing: string[] })
  // `agentId` is the agent that asked for it, or for which the user asked.
  | (CoordinationEventBase & { type: 'promotion.requested'; promotionId: string; repositoryId: string; transitionId: string; sourceBranch: string; targetBranch: string; sourceName: string; targetName: string; requiresApproval: boolean; requestedBy: 'user' | 'agent'; summary: string; status: PromotionStatus })
  | (CoordinationEventBase & { type: 'promotion.status_changed'; promotionId: string; sourceBranch: string; targetBranch: string; previousStatus: PromotionStatus; status: PromotionStatus; by: 'user' | 'system'; note: string; pullRequest: { number: number; url: string } | null });

/** The knowledge of the project. Without `agentId`, the user wrote it. */
type KnowledgeEventBase = Omit<CoordinationEventBase, 'agentId'> & { agentId: string | null; entryId: string; by: 'user' | 'agent'; authorName: string };

export type KnowledgeEvent =
  | (KnowledgeEventBase & { type: 'knowledge.created' | 'knowledge.updated' } & KnowledgeDraft)
  | (KnowledgeEventBase & { type: 'knowledge.deleted' });

export type StreamEvent = RuntimeEvent | CoordinationEvent | KnowledgeEvent;

export type StartSessionInput = {
  projectId: string;
  agentId: string;
  provider: string;
  instruction: string;
  attachments?: File[];
  /** Matches the first message with the one that this browser shows while it starts. */
  commandId?: string;
};

export type SessionCommandInput = {
  projectId: string;
  agentId: string;
  sessionId: string;
  commandId: string;
};

export type SendInstructionInput = SessionCommandInput & { instruction: string; attachments?: File[] };
export type WithdrawMessageInput = SessionCommandInput & { messageEventId: string };
export type ApprovalResponseInput = SessionCommandInput & {
  approvalId: string;
  resolution: 'approved' | 'rejected';
};

export type QuestionResponseInput = SessionCommandInput & { questionId: string } & (
  | { resolution: 'answered'; answers: string[][] }
  | { resolution: 'skipped' }
);

export type Unsubscribe = () => void;
export type RuntimeEventListener = (event: StreamEvent) => void;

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
  /** Takes back a message that still waits for its turn. */
  withdrawMessage(input: WithdrawMessageInput): Promise<void>;
}
