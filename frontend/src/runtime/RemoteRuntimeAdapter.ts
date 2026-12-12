import type { AgentangoApi } from '../api/client';
import { subscribeToProjectEvents } from '../api/eventStream';
import type { AgentRuntimeAdapter, ApprovalResponseInput, ProviderCapabilities, RuntimeEventListener, RuntimeSession, SendInstructionInput, SessionCommandInput, StartSessionInput, Unsubscribe } from './contract';

const capabilities: ProviderCapabilities = { start: 'supported', resume: 'supported', send: 'supported', cancel: 'supported', approvals: 'supported', messages: 'supported', artifacts: 'unsupported', usage: 'supported', externalSessions: 'unsupported' };

export class RemoteRuntimeAdapter implements AgentRuntimeAdapter {
  readonly provider = 'Agentango';
  readonly origin = 'live' as const;
  private cursors = new Map<string, number>();
  private subscriptions = new Set<Unsubscribe>();
  constructor(private api: AgentangoApi, private onConnectionError: (message: string) => void) {}
  setCursor(projectId: string, cursor: number): void { this.cursors.set(projectId, cursor); }
  getCapabilities(): ProviderCapabilities { return capabilities; }
  subscribe(projectId: string, listener: RuntimeEventListener): Unsubscribe {
    const subscription = subscribeToProjectEvents(this.api, projectId, this.cursors.get(projectId) ?? 0, listener, this.onConnectionError);
    const unsubscribe = () => subscription.close(); this.subscriptions.add(unsubscribe);
    return () => { unsubscribe(); this.subscriptions.delete(unsubscribe); };
  }
  async start(input: StartSessionInput): Promise<RuntimeSession> { return this.api.startSession(input.projectId, input.agentId, input.instruction, crypto.randomUUID()); }
  async resume(input: SessionCommandInput): Promise<RuntimeSession> { return this.api.resumeSession(input.projectId, input.sessionId, 'Continue the previous task.', input.commandId); }
  async send(input: SendInstructionInput): Promise<void> { await this.api.sendInstruction(input.projectId, input.sessionId, input.instruction, input.commandId); }
  async cancel(input: SessionCommandInput): Promise<void> { await this.api.cancel(input.projectId, input.sessionId, input.commandId); }
  async respondToApproval(input: ApprovalResponseInput): Promise<void> { await this.api.resolveApproval(input.projectId, input.approvalId, input.resolution, input.commandId); }
  async dispose(): Promise<void> { this.subscriptions.forEach((unsubscribe) => unsubscribe()); this.subscriptions.clear(); }
}
