import type { ActiveEnvironmentGraph, AgentWaiting, TaskSettings, AgentChanges, BrainBroCheck, BrainBroCollection, BrainBroConnection, BrainBroDisconnection, DictationStatus, GitHubAccount, KnowledgeDraft, KnowledgeEntry, KnowledgeKind, ProjectMemory, AgentGitHub, EnvironmentGraphDraft, EnvironmentGraphSuggestion, ApiAgent, ApiCommand, ApiConversation, ApiProject, ApiProvider, ApiRepository, ApiSession, ItemResponse, NewItem, NewRelationship, NewTemplate, AgentGroup, RelationshipChange, Template, ProjectBootstrap, FileDiff, PromotionResult, PromotionReview, ProjectUsage, RepositoryWorktrees, WorktreeRemoval } from './contracts';
import type { AgentPreferences } from '../preferences/preferences';
import type { RuntimeEvent } from '../runtime/contract';
import type { AgentWorkspace, WorkspaceMode } from '../types/canvas';
import type { ItemAction, Relationship } from '../types/coordination';

const API_BASE = '/api/v1';

/** Where the browser finds an image that the user sent. */
/** A file of the speech model of dictation. Its name changes with its content. */
export function dictationFileUrl(fileName: string): string { return `${API_BASE}/dictation/files/${encodeURIComponent(fileName)}/`; }
export function attachmentUrl(projectId: string, attachmentId: string): string { return `${API_BASE}/projects/${projectId}/attachments/${attachmentId}/`; }

/** Where the browser finds the icon of a project. Its address changes with the icon, so it can be cached. */
export function projectIconUrl(projectId: string, iconUpdatedAt: string | null | undefined): string | null {
  return iconUpdatedAt ? `${API_BASE}/projects/${projectId}/icon/?v=${encodeURIComponent(iconUpdatedAt)}` : null;
}

/** JSON, or a form with the files when there are any. */
function withAttachments(fields: Record<string, string>, attachments: File[] = []): Record<string, string> | FormData {
  if (attachments.length === 0) return fields;
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  for (const file of attachments) form.append('attachments', file);
  return form;
}
const PAGE_SIZE = 500;

/** How long an event took to reach this tab and to be shown, from the moment the backend sent it. */
export type TimingSample = { projectId: string; projectSequence: number; type: string; receivedMs: number; shownMs: number };

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); this.name = 'ApiError'; }
}

export class AgentangoApi {
  private csrfToken: string | null = null;
  async projects(): Promise<ApiProject[]> { return (await this.request<{ results: ApiProject[] }>('/projects/')).results; }
  async providers(): Promise<ApiProvider[]> { return (await this.request<{ results: ApiProvider[] }>('/providers/')).results; }
  createProject(input: { name: string; slug: string; localPath?: string }): Promise<ApiProject> { return this.mutate('/projects/', input); }
  updateProject(projectId: string, input: { name?: string; slug?: string; localPath?: string }): Promise<ApiProject> { return this.mutate(`/projects/${projectId}/`, input, 'PATCH'); }
  uploadProjectIcon(projectId: string, file: File): Promise<ApiProject> {
    const form = new FormData();
    form.append('icon', file);
    return this.mutate(`/projects/${projectId}/icon/`, form, 'PUT');
  }
  detectProjectIcon(projectId: string): Promise<ApiProject> { return this.mutate(`/projects/${projectId}/icon/detect/`, {}); }
  removeProjectIcon(projectId: string): Promise<ApiProject> { return this.mutate(`/projects/${projectId}/icon/`, undefined, 'DELETE'); }
  deleteProject(projectId: string): Promise<void> { return this.mutate(`/projects/${projectId}/`, undefined, 'DELETE'); }
  createRepository(projectId: string, input: { name: string; localPath: string }): Promise<ApiRepository> { return this.mutate(`/projects/${projectId}/repositories/`, input); }
  repositoryWorktrees(projectId: string, repositoryId: string): Promise<RepositoryWorktrees> { return this.request(`/projects/${projectId}/repositories/${repositoryId}/worktrees/`); }
  agentWorkspace(projectId: string, agentId: string): Promise<AgentWorkspace> { return this.request(`/projects/${projectId}/agents/${agentId}/workspace/`); }
  worktreeRemoval(projectId: string, agentId: string): Promise<WorktreeRemoval> { return this.request(`/projects/${projectId}/agents/${agentId}/workspace/removal/`); }
  restoreWorkspace(projectId: string, agentId: string): Promise<AgentWorkspace> { return this.mutate(`/projects/${projectId}/agents/${agentId}/workspace/restore/`, {}); }
  bootstrap(projectId: string): Promise<ProjectBootstrap> { return this.request(`/projects/${projectId}/bootstrap/`); }
  createAgent(projectId: string, input: { repositoryId: string | null; name: string; provider: string; model: string; reasoningEffort: string; approvalMode: string; workspaceMode: WorkspaceMode; baseBranch?: string; definition: string; newConversationPerTask?: boolean }): Promise<ApiAgent> { return this.mutate(`/projects/${projectId}/agents/`, input); }
  changeAgentPreferences(projectId: string, agentId: string, preferences: AgentPreferences): Promise<ApiAgent> { return this.mutate(`/projects/${projectId}/agents/${agentId}/`, preferences, 'PATCH'); }
  changeTaskSetting(projectId: string, agentId: string, change: TaskSettings): Promise<ApiAgent> { return this.mutate(`/projects/${projectId}/agents/${agentId}/`, change, 'PATCH'); }
  async waiting(projectId: string): Promise<AgentWaiting[]> { return (await this.request<{ results: AgentWaiting[] }>(`/projects/${projectId}/waiting/`)).results; }
  renameAgent(projectId: string, agentId: string, name: string): Promise<ApiAgent> { return this.mutate(`/projects/${projectId}/agents/${agentId}/`, { name }, 'PATCH'); }
  archiveAgent(projectId: string, agentId: string): Promise<ApiAgent> { return this.mutate(`/projects/${projectId}/agents/${agentId}/`, { status: 'archived' }, 'PATCH'); }
  deleteAgent(projectId: string, agentId: string, deleteWorktree = false): Promise<void> { return this.mutate(`/projects/${projectId}/agents/${agentId}/${deleteWorktree ? '?deleteWorktree=true' : ''}`, undefined, 'DELETE'); }
  startSession(projectId: string, agentId: string, instruction: string, commandId: string, attachments?: File[]): Promise<ApiSession> { return this.mutate(`/projects/${projectId}/sessions/`, withAttachments({ agentId, instruction, commandId }, attachments)); }
  sendInstruction(projectId: string, sessionId: string, instruction: string, commandId: string, attachments?: File[]): Promise<void> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/instructions/`, withAttachments({ instruction, commandId }, attachments)); }
  resumeSession(projectId: string, sessionId: string, instruction: string, commandId: string): Promise<ApiSession> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/resume/`, { instruction, commandId }); }
  async agentCommands(projectId: string, agentId: string): Promise<ApiCommand[]> { return (await this.request<{ results: ApiCommand[] }>(`/projects/${projectId}/agents/${agentId}/commands/`)).results; }
  async conversations(projectId: string, agentId: string): Promise<ApiConversation[]> { return (await this.request<{ results: ApiConversation[] }>(`/projects/${projectId}/sessions/?agentId=${agentId}&limit=${PAGE_SIZE}`)).results; }
  reopenSession(projectId: string, sessionId: string): Promise<ApiSession> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/reopen/`, {}); }
  /** Every event of a conversation, from the first one. */
  /** What the agents of a project used since a moment, or since always without one. */
  async usage(projectId: string, since: Date | null): Promise<ProjectUsage> { return this.request<ProjectUsage>(`/projects/${projectId}/usage/${since ? `?since=${encodeURIComponent(since.toISOString())}` : ''}`); }
  async sessionEvents(projectId: string, sessionId: string): Promise<RuntimeEvent[]> {
    const events: RuntimeEvent[] = [];
    for (let cursor = 0; ;) {
      const page = await this.request<{ results: RuntimeEvent[]; nextCursor: number }>(`/projects/${projectId}/events/?sessionId=${sessionId}&afterProjectSequence=${cursor}&limit=${PAGE_SIZE}`);
      events.push(...page.results);
      if (page.results.length < PAGE_SIZE) return events;
      cursor = page.nextCursor;
    }
  }
  /** `messageEventId` is the `message.created` event of a message that waits for its turn. */
  withdrawMessage(projectId: string, sessionId: string, messageEventId: string, commandId: string): Promise<void> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/messages/${messageEventId}/withdraw/`, { commandId }); }
  stop(projectId: string, sessionId: string): Promise<void> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/stop/`, {}); }
  cancel(projectId: string, sessionId: string, commandId: string): Promise<void> { return this.mutate(`/projects/${projectId}/sessions/${sessionId}/cancel/`, { commandId }); }
  resolveApproval(projectId: string, approvalId: string, resolution: 'approved' | 'rejected', commandId: string): Promise<void> { return this.mutate(`/projects/${projectId}/approvals/${approvalId}/resolve/`, { resolution, commandId }); }
  resolveQuestion(projectId: string, questionId: string, reply: { resolution: 'answered'; answers: string[][] } | { resolution: 'skipped' }, commandId: string): Promise<void> { return this.mutate(`/projects/${projectId}/questions/${questionId}/resolve/`, { ...reply, commandId }); }
  sendItem(projectId: string, item: NewItem): Promise<ItemResponse> { return this.mutate(`/projects/${projectId}/coordination/`, item); }
  changeItem(projectId: string, itemId: string, action: ItemAction): Promise<ItemResponse> { return this.mutate(`/projects/${projectId}/coordination/${itemId}/`, { action }); }
  createRelationship(projectId: string, relationship: NewRelationship): Promise<Relationship> { return this.mutate(`/projects/${projectId}/relationships/`, relationship); }
  changeRelationship(projectId: string, relationshipId: string, change: RelationshipChange): Promise<Relationship> { return this.mutate(`/projects/${projectId}/relationships/${relationshipId}/`, change, 'PATCH'); }
  async templates(): Promise<Template[]> { return (await this.request<{ results: Template[] }>('/templates/')).results; }
  saveTemplate(template: NewTemplate): Promise<Template> { return this.mutate('/templates/', template); }
  deleteTemplate(templateId: string): Promise<void> { return this.mutate(`/templates/${templateId}/`, undefined, 'DELETE'); }
  /** Creates all of its agents, in the same order, and its relationships, or nothing. */
  createAgentGroup(projectId: string, group: AgentGroup & { repositoryId: string }): Promise<{ agents: ApiAgent[]; relationships: Relationship[] }> { return this.mutate(`/projects/${projectId}/agent-groups/`, group); }
  deleteRelationship(projectId: string, relationshipId: string): Promise<void> { return this.mutate(`/projects/${projectId}/relationships/${relationshipId}/`, undefined, 'DELETE'); }
  /** The user gives an issue to an agent. `warning` says what GitHub could not confirm. */
  /** Asks GitHub again. A change of the pull request or its checks stays in the history. */
  agentGitHub(projectId: string, agentId: string): Promise<AgentGitHub> { return this.mutate(`/projects/${projectId}/agents/${agentId}/github/refresh/`, {}); }
  /** Asks GitHub what each promotion would move. A merged or closed pull request of a promotion stays in the history. */
  agentPromotions(projectId: string, agentId: string): Promise<PromotionReview> { return this.mutate(`/projects/${projectId}/agents/${agentId}/promotions/refresh/`, {}); }
  requestPromotion(projectId: string, agentId: string, transitionId: string, summary = ''): Promise<PromotionResult> { return this.mutate(`/projects/${projectId}/agents/${agentId}/promotions/`, { transitionId, summary }); }
  /** Approving opens its pull request. */
  decidePromotion(projectId: string, promotionId: string, decision: 'approve' | 'reject'): Promise<PromotionResult> { return this.mutate(`/projects/${projectId}/promotions/${promotionId}/${decision}/`, {}); }
  openPromotion(projectId: string, promotionId: string): Promise<PromotionResult> { return this.mutate(`/projects/${projectId}/promotions/${promotionId}/open/`, {}); }
  agentChanges(projectId: string, agentId: string): Promise<AgentChanges> { return this.request(`/projects/${projectId}/agents/${agentId}/changes/`); }
  agentFileDiff(projectId: string, agentId: string, path: string): Promise<FileDiff> { return this.request(`/projects/${projectId}/agents/${agentId}/changes/file/?path=${encodeURIComponent(path)}`); }
  activeEnvironmentGraph(projectId: string): Promise<ActiveEnvironmentGraph> { return this.request(`/projects/${projectId}/environment-graphs/active/`); }
  saveEnvironmentGraph(projectId: string, draft: EnvironmentGraphDraft): Promise<ActiveEnvironmentGraph> { return this.mutate(`/projects/${projectId}/environment-graphs/active/`, draft, 'PUT'); }
  async environmentGraphYaml(projectId: string): Promise<string> { return (await this.request<{ yaml: string }>(`/projects/${projectId}/environment-graphs/active/yaml/`)).yaml; }
  async importEnvironmentGraph(projectId: string, yaml: string): Promise<EnvironmentGraphDraft> { return (await this.mutate<{ graph: EnvironmentGraphDraft }>(`/projects/${projectId}/environment-graphs/import/`, { yaml })).graph; }
  async environmentGraphSuggestions(projectId: string): Promise<EnvironmentGraphSuggestion[]> { return (await this.request<{ results: EnvironmentGraphSuggestion[] }>(`/projects/${projectId}/environment-graphs/suggestions/`)).results; }
  githubAccount(): Promise<GitHubAccount> { return this.request('/settings/github/'); }
  brainbro(): Promise<BrainBroConnection> { return this.request('/settings/brainbro/'); }
  /** Without a token, the saved one stays. */
  saveBrainbro(input: { url: string; token?: string }): Promise<BrainBroConnection> { return this.mutate('/settings/brainbro/', input, 'PUT'); }
  deleteBrainbro(): Promise<BrainBroDisconnection> { return this.mutate('/settings/brainbro/', undefined, 'DELETE'); }
  /** The page of BrainBro where the user allows Agentango. BrainBro sends the browser back to the backend. */
  async signInBrainbro(url: string): Promise<string> { return (await this.mutate<{ authorizationUrl: string }>('/settings/brainbro/sign-in/', { url })).authorizationUrl; }
  /** With what is given, or with what is saved. */
  checkBrainbro(input: { url?: string; token?: string }): Promise<BrainBroCheck> { return this.mutate('/settings/brainbro/check/', input); }
  async brainbroCollections(): Promise<BrainBroCollection[]> { return (await this.request<{ results: BrainBroCollection[] }>('/settings/brainbro/collections/')).results; }
  async knowledge(projectId: string, filter: { query?: string; kind?: KnowledgeKind | null } = {}): Promise<KnowledgeEntry[]> {
    const params = new URLSearchParams();
    if (filter.query?.trim()) params.set('query', filter.query.trim());
    if (filter.kind) params.set('kind', filter.kind);
    const search = params.size ? `?${params}` : '';
    return (await this.request<{ results: KnowledgeEntry[] }>(`/projects/${projectId}/knowledge/${search}`)).results;
  }
  createKnowledge(projectId: string, draft: KnowledgeDraft): Promise<KnowledgeEntry> { return this.mutate(`/projects/${projectId}/knowledge/`, draft); }
  updateKnowledge(projectId: string, entryId: string, draft: KnowledgeDraft): Promise<KnowledgeEntry> { return this.mutate(`/projects/${projectId}/knowledge/${entryId}/`, draft, 'PATCH'); }
  deleteKnowledge(projectId: string, entryId: string): Promise<void> { return this.mutate(`/projects/${projectId}/knowledge/${entryId}/`, undefined, 'DELETE'); }
  projectMemory(projectId: string): Promise<ProjectMemory> { return this.request(`/projects/${projectId}/memory/`); }
  saveProjectMemory(projectId: string, input: { enabled: boolean; collectionId?: string; collectionName?: string }): Promise<ProjectMemory> { return this.mutate(`/projects/${projectId}/memory/`, input, 'PUT'); }
  dictation(): Promise<DictationStatus> { return this.request('/dictation/'); }
  downloadDictation(): Promise<DictationStatus> { return this.mutate('/dictation/', undefined); }
  reportTiming(samples: TimingSample[]): Promise<void> { return this.mutate('/timing/', { samples }); }
  streamUrl(cursors: { projectId: string; after: number }[]): string { return `${API_BASE}/events/stream/?${cursors.map(({ projectId, after }) => `after=${projectId}:${after}`).join('&')}`; }
  private async mutate<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
    if (!this.csrfToken) this.csrfToken = (await this.request<{ csrfToken: string }>('/csrf/')).csrfToken;
    // The browser sets the type of a form, with its boundary.
    if (body instanceof FormData) return this.request(path, { method, headers: { 'X-CSRFToken': this.csrfToken }, body });
    return this.request(path, { method, headers: { 'Content-Type': 'application/json', 'X-CSRFToken': this.csrfToken }, body: body === undefined ? undefined : JSON.stringify(body) });
  }
  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${API_BASE}${path}`, { credentials: 'same-origin', ...init });
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
      throw new ApiError(payload?.error?.code ?? 'request_failed', payload?.error?.message ?? `Request failed with status ${response.status}.`, response.status);
    }
    if (response.status === 202 || response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }
}
