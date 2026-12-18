import type { ApprovalMode, ModelOption } from '../api/contracts';
import type { AgentData } from '../types/canvas';

/** How an agent runs. An empty model or effort leaves the choice to the provider. */
export type AgentPreferences = { model: string; reasoningEffort: string; approvalMode: ApprovalMode };

export function preferencesOf({ model, reasoningEffort, approvalMode }: Partial<Pick<AgentData, 'model' | 'reasoningEffort' | 'approvalMode'>>): AgentPreferences {
  return { model: model ?? '', reasoningEffort: reasoningEffort ?? '', approvalMode: approvalMode ?? 'ask' };
}

export function samePreferences(left: AgentPreferences, right: AgentPreferences): boolean {
  return left.model === right.model && left.reasoningEffort === right.reasoningEffort && left.approvalMode === right.approvalMode;
}

const effortNames: Record<string, string> = { '': 'Default effort', xhigh: 'Extra high' };

export function effortName(effort: string): string {
  return effortNames[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);
}

/** Without a catalog, or for a model that left it, the agent can still use what it has. */
export function findModel(models: ModelOption[], id: string): ModelOption {
  return models.find((model) => model.id === id)
    ?? { id, name: id || 'Default', description: '', reasoningEfforts: [], approvalModes: ['ask', 'auto_review'], older: false };
}

/** Changes the model, and leaves the preferences that the new one does not have. */
export function withModel(preferences: AgentPreferences, models: ModelOption[], id: string): AgentPreferences {
  const model = findModel(models, id);
  return {
    model: id,
    reasoningEffort: model.reasoningEfforts.some((effort) => effort.id === preferences.reasoningEffort) ? preferences.reasoningEffort : '',
    approvalMode: model.approvalModes.includes(preferences.approvalMode) ? preferences.approvalMode : 'ask',
  };
}
