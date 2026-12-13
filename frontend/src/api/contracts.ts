import type { DataOrigin, RuntimeEvent, RuntimeStatus } from '../runtime/contract';
import type { AgentQuestion, ToolCall } from '../types/canvas';

export type ApiProject = { id: string; name: string; slug: string; status: 'active' | 'archived' };
export type ApiRepository = { id: string; projectId: string; name: string; localPath: string; status: string };
export type ApprovalMode = 'ask' | 'auto_review';
export type ModelOption = { id: string; name: string; description: string; reasoningEfforts: Array<{ id: string; description: string }>; approvalModes: ApprovalMode[]; older: boolean };
export type ProviderConfiguration = { models: ModelOption[] };
export type ApiAgent = { id: string; projectId: string; repositoryId: string | null; name: string; provider: string; model: string; reasoningEffort: string; approvalMode: ApprovalMode; definition: string; status: 'idle' | 'active' | 'archived' };
export type ApiProvider = { id: string; name: string; available: boolean; authenticated: boolean; version: string | null; reason: string | null; capabilities: Record<string, 'supported' | 'unsupported' | 'unknown'>; configuration: ProviderConfiguration };
export type ApiSession = { id: string; projectId: string; agentId: string; provider: string; status: RuntimeStatus; origin: DataOrigin };
export type ApiApproval = { id: string; projectId: string; agentId: string; sessionId: string; title: string; summary: string; tool: ToolCall | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled' };
export type ApiQuestion = { id: string; projectId: string; agentId: string; sessionId: string; questions: AgentQuestion[]; status: 'pending' | 'answered' | 'skipped' | 'cancelled' };
export type ProjectBootstrap = { project: ApiProject; repositories: ApiRepository[]; agents: ApiAgent[]; sessions: ApiSession[]; approvals: ApiApproval[]; questions: ApiQuestion[]; events: RuntimeEvent[]; cursor: number };
export type EventPage = { results: RuntimeEvent[]; nextCursor: number };
