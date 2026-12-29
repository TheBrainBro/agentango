import type { Edge, Node } from '@xyflow/react';
import type { ContextUsage, DataOrigin, DiscardReason, ReceivedItem, RuntimeStatus } from '../runtime/contract';

/** The built-in providers, or the name of one that an adapter registered in the backend. */
export type AgentProvider = 'Claude Code' | 'Codex' | 'Simulator' | (string & {});
export type AgentStatus = 'Working' | 'Blocked' | 'Idle';

export type ActionKind = 'error' | 'approval' | 'question' | 'blocker' | 'decision' | 'handoff' | 'review';

export type ToolKind = 'command' | 'read' | 'edit' | 'search' | 'web' | 'agent' | 'reasoning' | 'tool';

/** What an agent runs or wants to run. `detail` is the command, file, pattern or URL. */
export type ToolCall = { kind: ToolKind; name: string; detail: string; description: string };

/** What came out of a tool call, or of the reasoning of the agent. With `truncated`, the output only
 * has its beginning and its end. */
export type ToolResult = { status: 'completed' | 'failed' | 'rejected'; output: string; truncated: boolean };

/** One question of an agent. `allowOther` accepts a text that is not one of the options. */
export type AgentQuestion = {
  question: string;
  header: string;
  options: Array<{ label: string; description: string }>;
  multiSelect: boolean;
  allowOther: boolean;
  isSecret: boolean;
};

/** The questions that an agent asked at once, and how they ended. `answers` has a list for each
 * one. `response` is the message that answered all of them. */
export type QuestionRecord = {
  questions: AgentQuestion[];
  status: 'pending' | 'answered' | 'skipped' | 'cancelled';
  answers?: string[][];
  response?: string;
};

export type TimelineEntry = {
  id: string;
  type: 'user' | 'assistant' | 'activity' | 'error' | 'question';
  content: string;
  tool?: ToolCall;
  /** Identifies a tool call, so its result finds it. */
  callKey?: string;
  result?: ToolResult;
  question?: QuestionRecord;
  /** Another agent sent this message, not the user. */
  received?: ReceivedItem;
  /** The images that the user sent with this message. */
  attachments?: SentAttachment[];
  /** A message of the user that the agent has not received: it waits for its turn, or it never will. */
  queue?: QueuedState;
  /** A message of the user that the backend has not confirmed yet. The real one replaces it. */
  sending?: SendingState;
};

/** `unconfirmed` only says that it takes long: the message can still arrive. */
export type SendingState = { commandId: string; status: 'sending' | 'unconfirmed' };

export type QueuedState = { status: 'queued' } | { status: 'discarded'; reason: DiscardReason };

export type SentAttachment = { id: string; name: string; url: string; mediaType: string; size: number };

export type AgentAction = {
  id: string;
  kind: ActionKind;
  title: string;
  summary: string;
  age: string;
  resolvable?: boolean;
  tool?: ToolCall;
  questions?: AgentQuestion[];
  /** The answer of the user, on its way to the backend. The action is hidden meanwhile. */
  applying?: 'approved' | 'rejected' | 'answered' | 'skipped';
};

export type SessionFailure = { sessionId: string; message: string; occurredAt: string };

export type WorkspaceMode = 'folder' | 'worktree';

/** Where an agent works. `path` is null until its worktree exists, and `branch` without one. */
export type AgentWorkspace = {
  mode: WorkspaceMode;
  path: string | null;
  branch: string | null;
  uncommittedChanges: number | null;
  problem: string | null;
  /** Its folder was deleted, and it can be created again. */
  canRestore: boolean;
  /** Why the last new conversation kept this branch instead of going back to the base. */
  kept?: string | null;
};

export type AgentData = {
  name: string;
  provider: AgentProvider;
  model?: string;
  /** The model as the provider names it, for the canvas. */
  modelName?: string;
  reasoningEffort?: string;
  approvalMode?: 'ask' | 'auto_review';
  project: string;
  projectName?: string;
  repositoryId?: string | null;
  repository: string;
  workspace?: AgentWorkspace;
  status: AgentStatus;
  task: string;
  definition: string;
  /** Each handoff or review that it receives starts a conversation of its own. */
  newConversationPerTask?: boolean;
  /** The work that its arrows bring in the same chain starts one turn, when all of it arrived. */
  waitForAll?: boolean;
  /** The names of the agents whose work it still waits for, while it waits. */
  waitingFor?: string[];
  /** The ones of the current conversation. The others are in its history. */
  events: TimelineEntry[];
  /** The current conversation is older than its first event here, and the rest has to be loaded. */
  historyMissing?: boolean;
  actions?: AgentAction[];
  origin: DataOrigin;
  sessionId?: string;
  sessionStatus?: RuntimeStatus;
  /** The last failure. It can belong to an older session than the current one. */
  lastFailure?: SessionFailure;
  /** How full the context of the current conversation is. Without it, nobody said yet. */
  contextUsage?: ContextUsage;
};

export type AgentNode = Node<AgentData, 'agent'>;
export type RelationshipKind = 'message' | 'dependency' | 'handoff' | 'review';

/** `stopped`: it ended before the work was right, and the user has not seen it yet. */
export type CycleState = { round: number; maxRounds: number; status: 'idle' | 'running' | 'stopped' };

export type RelationshipData = {
  kind: RelationshipKind;
  summary: string;
  artifacts: string[];
  createdAt: string;
  /** Of what is really sent. Without it, the relationship is only a drawing of this browser. */
  itemId?: string;
  waitsForUser?: boolean;
  /** Of a relationship that lasts, which sends each time its source ends a turn. */
  relationshipId?: string;
  paused?: boolean;
  /** Of one that goes back until the work is right. */
  cycle?: CycleState;
  /** It leaves the last agent of a cycle, so it only goes when the work is right. */
  whenRight?: boolean;
};

export type AgentEdge = Edge<RelationshipData, 'relationship'>;
