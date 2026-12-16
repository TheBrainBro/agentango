import type { ContextUsage, DataOrigin, RuntimeEvent, RuntimeStatus } from '../runtime/contract';
import type { AgentQuestion, ToolCall, WorkspaceMode } from '../types/canvas';
import type { ArtifactReference, CoordinationItem, CoordinationKind, Relationship, TaskClaim } from '../types/coordination';

export type ApiProject = { id: string; name: string; slug: string; status: 'active' | 'archived' };
export type ApiRepository = { id: string; projectId: string; name: string; localPath: string; status: string };
/** `reason` says why the agents of the codebase cannot have a worktree. */
export type RepositoryWorktrees = { available: boolean; reason: string | null; currentBranch: string | null; branches: string[]; uncommittedChanges: number | null };
/** What goes when the folder of an agent is deleted. `reason` says why it cannot be deleted. */
export type WorktreeRemoval = { available: boolean; reason: string | null; ignoredFiles: string[]; keptBranches: string[] };
export type ApprovalMode = 'ask' | 'auto_review';
export type ModelOption = { id: string; name: string; description: string; reasoningEfforts: Array<{ id: string; description: string }>; approvalModes: ApprovalMode[]; older: boolean };
export type ProviderConfiguration = { models: ModelOption[] };
export type ApiAgent = { id: string; projectId: string; repositoryId: string | null; name: string; provider: string; model: string; reasoningEffort: string; approvalMode: ApprovalMode; workspaceMode: WorkspaceMode; baseBranch: string; branch: string; workspacePath: string; definition: string; status: 'idle' | 'active' | 'archived' };
export type ApiProvider = { id: string; name: string; available: boolean; authenticated: boolean; version: string | null; reason: string | null; capabilities: Record<string, 'supported' | 'unsupported' | 'unknown'>; configuration: ProviderConfiguration };
/** `contextUsage` is the last reading of the conversation, or null before its first one. */
export type ApiSession = { id: string; projectId: string; agentId: string; provider: string; status: RuntimeStatus; origin: DataOrigin; contextUsage?: ContextUsage | null };
export type ApiApproval = { id: string; projectId: string; agentId: string; sessionId: string; title: string; summary: string; tool: ToolCall | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled' };
export type ApiQuestion = { id: string; projectId: string; agentId: string; sessionId: string; questions: AgentQuestion[]; status: 'pending' | 'answered' | 'skipped' | 'cancelled' };
/** What the user can write after `/`, as the provider names it. */
export type ApiCommand = { name: string; description: string; argumentHint: string; aliases: string[] };
/** A conversation in the history of an agent. */
export type ApiConversation = ApiSession & { providerSessionId: string; startedAt: string; lastEventAt: string | null; firstMessage: string };
export type ProjectBootstrap = { project: ApiProject; repositories: ApiRepository[]; agents: ApiAgent[]; sessions: ApiSession[]; approvals: ApiApproval[]; questions: ApiQuestion[]; events: RuntimeEvent[]; coordination: CoordinationItem[]; claims: TaskClaim[]; relationships: Relationship[]; cursor: number };
/** `problem` says why the agent that receives it could not start. The item is saved anyway. */
export type ItemResponse = { item: CoordinationItem; problem: string | null };
export type NewRelationship = Pick<Relationship, 'kind' | 'sourceId' | 'targetId' | 'instructions'>;
export type NewItem = { commandId: string; kind: CoordinationKind; senderId: string; recipientId: string; content: string; artifacts: ArtifactReference[] };
/** What a turn used, by kind of token. Null is a count that the provider did not report. */
export type TokenCounts = { input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null; reasoning: number | null };
export type TurnOutcome = 'completed' | 'failed' | 'interrupted' | 'unknown';
/** `estimatedCostUsd` is an estimate at API prices for the `turnsWithCost` turns that reported one. */
export type UsageTotals = { turns: number; tokens: TokenCounts; estimatedCostUsd: number | null; turnsWithCost: number };
export type UsageTurn = { id: string; occurredAt: string; agentId: string; agentName: string; sessionId: string; provider: string; outcome: TurnOutcome; tokens: TokenCounts; estimatedCostUsd: number | null };
/** The last reading of a quota. `utilization` goes from 0 to 1, and `resetsAt` is in Unix seconds. */
export type RateLimitReading = { provider: string; rateLimitType: string | null; status: string | null; utilization: number | null; resetsAt: number | null; windowMinutes: number | null; limitName: string | null; reportedAt: string };
export type ProjectUsage = {
  totals: UsageTotals;
  providers: Array<UsageTotals & { provider: string }>;
  agents: Array<UsageTotals & { agentId: string; agentName: string; provider: string }>;
  sessions: Array<UsageTotals & { sessionId: string; agentId: string; agentName: string; provider: string; firstTurnAt: string; lastTurnAt: string }>;
  turns: UsageTurn[];
  rateLimits: RateLimitReading[];
};

export type ChecksState = 'passing' | 'failing' | 'pending' | 'none';
export type CheckRun = { name: string; state: 'passing' | 'failing' | 'pending' | 'skipped'; url: string };
export type PullRequest = { number: number; title: string; state: 'open' | 'merged' | 'closed'; draft: boolean; url: string; baseBranch: string; headBranch: string; headSha: string };

/** What GitHub says of the branch of an agent now. `problem` says why something is missing. */
export type AgentGitHub = {
  repository: { fullName: string; url: string; defaultBranch: string } | null;
  branch: string | null;
  pullRequest: PullRequest | null;
  checks: { state: ChecksState; runs: CheckRun[] } | null;
  problem: { code: string; message: string } | null;
  checkedAt: string;
};

export type ChangedFile = { path: string; status: 'added' | 'deleted' | 'modified'; additions: number; deletions: number; binary: boolean };
/** What an agent changed from where its work began, committed or not. */
export type AgentChanges = { base: { name: string; commit: string } | null; files: ChangedFile[]; truncated: boolean; problem: string | null };
export type FileDiff = { path: string; patch: string; truncated: boolean; binary: boolean };

export type ApiEnvironment = { id: string; key: string; name: string; branch: string; position: number; metadata: Record<string, unknown> };
export type ApiEnvironmentTransition = { id: string; sourceId: string; targetId: string; name: string; requiresApproval: boolean };
export type ApiEnvironmentGraph = { id: string; name: string; version: number; isActive: boolean; environments: ApiEnvironment[]; transitions: ApiEnvironmentTransition[] };
/** The active graph of a project, and the branches whose promotions always need approval. */
export type ActiveEnvironmentGraph = { graph: ApiEnvironmentGraph | null; protectedBranches: string[] };
/** A graph as the editor and the YAML file write it: transitions name environments by their key. */
export type EnvironmentGraphDraft = {
  name: string;
  environments: { key: string; name: string; branch: string }[];
  transitions: { from: string; to: string; requiresApproval: boolean }[];
};
export type EnvironmentGraphSuggestion = {
  id: string;
  source: 'template' | 'repository' | 'dotclaude';
  label: string;
  description: string;
  graph: EnvironmentGraphDraft | null;
  /** Why the file of the codebase cannot be used. */
  problem: string | null;
  /** For the file of the codebase: whether it is the saved graph, or null when there is none to compare. */
  matchesSaved?: boolean | null;
};
