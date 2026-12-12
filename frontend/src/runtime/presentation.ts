export function presentRuntimeEvent(event: string): string {
  return event.replace(/^Simulated session initialized$/i, 'Session started');
}
