import type { RuntimeEvent } from '../runtime/contract';

export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  private listeners: Array<(message: MessageEvent<string>) => void> = [];
  constructor(public url: string) { FakeEventSource.instances.push(this); }
  addEventListener(_type: string, listener: (message: MessageEvent<string>) => void) { this.listeners.push(listener); }
  close() { this.closed = true; }
  emit(event: RuntimeEvent) { this.listeners.forEach((listener) => listener({ data: JSON.stringify(event) } as MessageEvent<string>)); }
}

export function runtimeEvent(projectId: string, projectSequence: number): RuntimeEvent {
  return {
    schemaVersion: 1, eventId: `${projectId}-${projectSequence}`, sequence: projectSequence, projectSequence, occurredAt: '2026-12-12T00:00:00Z',
    projectId, agentId: `${projectId}-agent`, sessionId: `${projectId}-session`, origin: 'live', type: 'activity.reported', summary: `Event ${projectSequence}`,
  };
}
