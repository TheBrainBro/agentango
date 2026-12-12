import type { DataOrigin, RuntimeEvent, RuntimeStatus } from '../runtime/contract';

export type ApiProject = { id: string; name: string; slug: string; status: 'active' | 'archived' };
export type ApiRepository = { id: string; projectId: string; name: string; status: string };
export type ApiAgent = { id: string; projectId: string; repositoryId: string | null; name: string; provider: string; definition: string; status: 'idle' | 'active' | 'archived' };
export type ApiSession = { id: string; projectId: string; agentId: string; provider: string; status: RuntimeStatus; origin: DataOrigin };
export type ApiApproval = { id: string; projectId: string; agentId: string; sessionId: string; title: string; summary: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled' };
export type ProjectBootstrap = { project: ApiProject; repositories: ApiRepository[]; agents: ApiAgent[]; sessions: ApiSession[]; approvals: ApiApproval[]; events: RuntimeEvent[]; cursor: number };
export type EventPage = { results: RuntimeEvent[]; nextCursor: number };
