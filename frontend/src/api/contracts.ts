import type { ContextUsage, DataOrigin, RuntimeEvent, RuntimeStatus } from '../runtime/contract';
import type { AgentQuestion, ToolCall, WorkspaceMode } from '../types/canvas';
import type { ArtifactReference, CoordinationItem, CoordinationKind, Relationship, TaskClaim } from '../types/coordination';

/** `iconUpdatedAt` is null while the project has no icon. */
export type ApiProject = { id: string; name: string; slug: string; status: 'active' | 'archived'; iconUpdatedAt?: string | null };
export type ApiRepository = { id: string; projectId: string; name: string; localPath: string; status: string };
/** `reason` says why the agents of the codebase cannot have a worktree. */
export type RepositoryWorktrees = { available: boolean; reason: string | null; currentBranch: string | null; branches: string[]; uncommittedChanges: number | null };
/** What goes when the folder of an agent is deleted. `reason` says why it cannot be deleted. */
export type WorktreeRemoval = { available: boolean; reason: string | null; ignoredFiles: string[]; keptBranches: string[] };
export type ApprovalMode = 'ask' | 'auto_review';
export type ModelOption = { id: string; name: string; description: string; reasoningEfforts: Array<{ id: string; description: string }>; approvalModes: ApprovalMode[]; older: boolean };
export type ProviderConfiguration = { models: ModelOption[] };
export type ApiAgent = { id: string; projectId: string; repositoryId: string | null; name: string; provider: string; model: string; reasoningEffort: string; approvalMode: ApprovalMode; workspaceMode: WorkspaceMode; baseBranch: string; branch: string; workspacePath: string; definition: string; newConversationPerTask: boolean; waitForAll?: boolean; status: 'idle' | 'active' | 'archived' };
/** How an agent takes the work that its arrows bring. */
export type TaskSettings = { newConversationPerTask?: boolean; waitForAll?: boolean };
/** An agent that waits for more work of one chain before it starts: who sent theirs, and who not yet. */
export type AgentWaiting = { agentId: string; chain: string; arrivedFrom: string[]; waitingFor: string[] };
export type ApiProvider = { id: string; name: string; available: boolean; authenticated: boolean; version: string | null; reason: string | null; capabilities: Record<string, 'supported' | 'unsupported' | 'unknown'>; configuration: ProviderConfiguration };
/** `contextUsage` is the last reading of the conversation, or null before its first one. */
export type ApiSession = { id: string; projectId: string; agentId: string; provider: string; status: RuntimeStatus; origin: DataOrigin; contextUsage?: ContextUsage | null };
export type ApiApproval = { id: string; projectId: string; agentId: string; sessionId: string; title: string; summary: string; tool: ToolCall | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled' };
export type ApiQuestion = { id: string; projectId: string; agentId: string; sessionId: string; questions: AgentQuestion[]; status: 'pending' | 'answered' | 'skipped' | 'cancelled' };
/** What the user can write after `/`, as the provider names it. */
export type ApiCommand = { name: string; description: string; argumentHint: string; aliases: string[] };
/** A conversation in the history of an agent. */
export type ApiConversation = ApiSession & { providerSessionId: string; startedAt: string; lastEventAt: string | null; firstMessage: string };
export type ProjectBootstrap = { project: ApiProject; repositories: ApiRepository[]; agents: ApiAgent[]; sessions: ApiSession[]; approvals: ApiApproval[]; questions: ApiQuestion[]; events: RuntimeEvent[]; coordination: CoordinationItem[]; claims: TaskClaim[]; relationships: Relationship[]; promotions?: Promotion[]; cursor: number };
/** `problem` says why the agent that receives it could not start. The item is saved anyway. */
export type ItemResponse = { item: CoordinationItem; problem: string | null };
export type NewRelationship = Pick<Relationship, 'kind' | 'sourceId' | 'targetId' | 'instructions' | 'maxRounds'>;
export type RelationshipChange = Partial<Pick<Relationship, 'paused' | 'instructions' | 'maxRounds'>>;

/** An agent of a template. Without a provider, the user chooses it each time. */
export type TemplateAgent = { key: string; name: string; provider?: string; model?: string; reasoningEffort?: string; approvalMode?: 'ask' | 'auto_review'; newConversationPerTask?: boolean; x: number; y: number };
export type TemplateRelationship = { source: string; target: string; kind: Relationship['kind']; instructions: string; maxRounds: number | null };
export type AgentGroup = { agents: TemplateAgent[]; relationships: TemplateRelationship[] };
export type NewTemplate = AgentGroup & { name: string; description: string };
/** A group of agents to create again in any project. The ones of Agentango cannot be deleted. */
export type Template = NewTemplate & { id: string; builtIn: boolean };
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

export type PromotionStatus = 'awaiting_approval' | 'approved' | 'rejected' | 'opened' | 'merged' | 'closed';
/** A request to move what one environment has to the next one, through a pull request. Agentango never merges it. */
export type Promotion = {
  id: string;
  projectId: string;
  agentId: string;
  repositoryId: string;
  transitionId: string;
  sourceBranch: string;
  targetBranch: string;
  requiresApproval: boolean;
  requestedBy: 'user' | 'agent';
  summary: string;
  status: PromotionStatus;
  note: string;
  pullRequest: { number: number; url: string } | null;
  createdAt: string;
  updatedAt: string;
};
export type PromotionEnvironment = { key: string; name: string; branch: string };
export type PromotionCommit = { sha: string; title: string; author: string; url: string };
/** What the source branch has that the target one does not. `commits` are the first ones, the oldest first. */
export type PromotionComparison = { aheadBy: number; behindBy: number; commits: PromotionCommit[]; files: number; additions: number; deletions: number; url: string };
export type PromotionReviewItem = {
  id: string;
  source: PromotionEnvironment;
  target: PromotionEnvironment;
  requiresApproval: boolean;
  comparison: PromotionComparison | null;
  checks: { state: ChecksState; runs: CheckRun[] } | null;
  pullRequest: PullRequest | null;
  promotion: Promotion | null;
  problem: { code: string; message: string } | null;
};
/** The promotions of the active environments, for the codebase of an agent. */
export type PromotionReview = {
  repositoryId: string | null;
  repository: { fullName: string; url: string; defaultBranch: string } | null;
  transitions: PromotionReviewItem[];
  problem: { code: string; message: string } | null;
  checkedAt: string;
};
/** `problem` says why GitHub could not open the pull request: the promotion stays approved, to try again. */
export type PromotionResult = { promotion: Promotion; problem: { code: string; message: string } | null; created?: boolean };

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
  source: 'template' | 'repository';
  label: string;
  description: string;
  graph: EnvironmentGraphDraft | null;
  /** Why the file of the codebase cannot be used. */
  problem: string | null;
  /** For the file of the codebase: whether it is the saved graph, or null when there is none to compare. */
  matchesSaved?: boolean | null;
};

/**
 * The BrainBro of Agentango, for every project. The API never returns its tokens. `auth` says whether it was connected
 * with a personal token or by signing in with BrainBro (OAuth); `signedOut`, that the sign-in expired or was
 * disconnected in BrainBro.
 */
/** The account of the GitHub CLI on this computer, or why it cannot be used. */
export type GitHubAccount = { login: string | null; url: string | null; problem: { code: string; message: string } | null };
export type BrainBroConnection = { connected: boolean; url: string; auth: 'token' | 'oauth' | null; hasToken: boolean; signedOut: boolean; updatedAt: string | null };
/** What disconnecting BrainBro did: `revoked`, that BrainBro ended the sign-in, so it no longer lists Agentango. */
export type BrainBroDisconnection = { revoked: boolean };
/** The tools that BrainBro offers, and the ones that only read and run without asking. */
export type BrainBroCheck = { tools: string[]; readOnlyTools: string[] };
/** A collection of BrainBro. `parent` is the id of the collection it is in. */
/** The offline speech model of dictation. `files` names its files once it is `ready`. */
export type DictationStatus = { state: 'missing' | 'downloading' | 'ready' | 'failed'; language: string; received: number; total: number; error: string | null; files: { wasm: string; wasmRelaxed: string; model: string; vad: string } | null };
export type BrainBroCollection = { id: string; name: string; kind: string; parent: string | null };
/** Whether the agents of a project use BrainBro, and in which collection. `connected` says whether BrainBro is. */
export type KnowledgeKind = 'decision' | 'finding' | 'convention' | 'pitfall';
/** The user, or an agent by its name. A deleted agent keeps the name it had, without its id. */
export type KnowledgeAuthor = { kind: 'user' | 'agent'; agentId: string | null; name: string };
export type KnowledgeEntry = { id: string; projectId: string; kind: KnowledgeKind; title: string; content: string; createdBy: KnowledgeAuthor; updatedBy: KnowledgeAuthor; createdAt: string; updatedAt: string };
export type KnowledgeDraft = Pick<KnowledgeEntry, 'kind' | 'title' | 'content'>;
export type ProjectMemory = { enabled: boolean; collectionId: string | null; collectionName: string | null; connected: boolean };
