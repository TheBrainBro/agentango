import type { AgentangoApi } from '../api/client';
import { subscribeToEvents } from '../api/eventStream';
import type { AgentRuntimeAdapter, ApprovalResponseInput, ProviderCapabilities, QuestionResponseInput, RuntimeEventListener, RuntimeSession, SendInstructionInput, SessionCommandInput, StartSessionInput, Unsubscribe, WithdrawMessageInput } from './contract';

const capabilities: ProviderCapabilities = { start: 'supported', resume: 'supported', send: 'supported', cancel: 'supported', approvals: 'supported', messages: 'supported', artifacts: 'unsupported', usage: 'supported', externalSessions: 'unsupported' };

export class RemoteRuntimeAdapter implements AgentRuntimeAdapter {
  readonly provider = 'Agentango';
  readonly origin = 'live' as const;
  private cursors = new Map<string, number>();
  constructor(private api: AgentangoApi, private onConnectionError: (message: string) => void) {}
  setCursor(projectId: string, cursor: number): void { this.cursors.set(projectId, cursor); }
  getCapabilities(): ProviderCapabilities { return capabilities; }
  subscribe(projectIds: string[], listener: RuntimeEventListener): Unsubscribe {
    // The stream moves these cursors, so subscribing again does not replay events already shown.
    return subscribeToEvents(this.api, projectIds, this.cursors, listener, this.onConnectionError).close;
  }
  async start(input: StartSessionInput): Promise<RuntimeSession> { return this.api.startSession(input.projectId, input.agentId, input.instruction, input.commandId ?? crypto.randomUUID(), input.attachments); }
  async resume(input: SessionCommandInput): Promise<RuntimeSession> { return this.api.resumeSession(input.projectId, input.sessionId, 'Continue the previous task.', input.commandId); }
  async send(input: SendInstructionInput): Promise<void> { await this.api.sendInstruction(input.projectId, input.sessionId, input.instruction, input.commandId, input.attachments); }
  async stop(input: Pick<SessionCommandInput, 'projectId' | 'sessionId'>): Promise<void> { await this.api.stop(input.projectId, input.sessionId); }
  async cancel(input: SessionCommandInput): Promise<void> { await this.api.cancel(input.projectId, input.sessionId, input.commandId); }
  async respondToApproval(input: ApprovalResponseInput): Promise<void> { await this.api.resolveApproval(input.projectId, input.approvalId, input.resolution, input.commandId); }
  async withdrawMessage(input: WithdrawMessageInput): Promise<void> { await this.api.withdrawMessage(input.projectId, input.sessionId, input.messageEventId, input.commandId); }
  async respondToQuestion(input: QuestionResponseInput): Promise<void> { await this.api.resolveQuestion(input.projectId, input.questionId, input.resolution === 'answered' ? { resolution: input.resolution, answers: input.answers } : { resolution: input.resolution }, input.commandId); }
}
