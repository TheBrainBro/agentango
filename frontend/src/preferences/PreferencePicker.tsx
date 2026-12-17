import { Brain, ShieldCheck } from 'lucide-react';

import type { ApprovalMode, ModelOption } from '../api/contracts';
import { SelectMenu, type SelectOption } from '../menu/SelectMenu';
import { effortName, findModel, withModel, type AgentPreferences } from './preferences';

type PreferencePickerProps = {
  preferences: AgentPreferences;
  models: ModelOption[];
  /** When the changes start to count. */
  note?: string;
  /** The same for the approvals, when it is another moment. */
  approvalsNote?: string;
  onChange: (preferences: AgentPreferences) => void;
};

const approvalOptions: Array<SelectOption & { value: ApprovalMode }> = [
  { value: 'ask', name: 'Ask every time', description: 'You approve what the agent wants to run' },
  { value: 'auto_review', name: 'Auto review', description: 'The provider approves what it considers safe, inside its sandbox' },
];

/** The model, the effort and the approvals of an agent, next to the text of its task. */
export function PreferencePicker({ preferences, models, note, approvalsNote = note, onChange }: PreferencePickerProps) {
  const model = findModel(models, preferences.model);
  const listed = models.some((option) => option.id === model.id) ? models : [model, ...models];
  const efforts = [{ id: '', description: 'What the provider has in its settings' }, ...model.reasoningEfforts];
  // The agent can have an effort that its model no longer lists.
  if (!efforts.some((effort) => effort.id === preferences.reasoningEffort)) efforts.push({ id: preferences.reasoningEffort, description: '' });

  return (
    <div className="preference-picker">
      <SelectMenu
        label="Model"
        value={preferences.model}
        options={listed.map((option) => ({ value: option.id, name: option.name, description: option.description, secondary: option.older }))}
        moreLabel="More models"
        note={note}
        onChange={(id) => onChange(withModel(preferences, models, id))}
      />
      {efforts.length > 1 && (
        <SelectMenu
          label="Reasoning effort"
          value={preferences.reasoningEffort}
          icon={<Brain size={14} aria-hidden="true" />}
          options={efforts.map((effort) => ({ value: effort.id, name: effortName(effort.id), description: effort.description }))}
          note={note}
          onChange={(reasoningEffort) => onChange({ ...preferences, reasoningEffort })}
        />
      )}
      <SelectMenu
        label="Approvals"
        value={preferences.approvalMode}
        icon={<ShieldCheck size={14} aria-hidden="true" />}
        options={approvalOptions.map((option) => ({ ...option, disabledReason: model.approvalModes.includes(option.value) ? undefined : `${model.name} does not have it` }))}
        note={approvalsNote}
        onChange={(approvalMode) => onChange({ ...preferences, approvalMode: approvalMode as ApprovalMode })}
      />
    </div>
  );
}
