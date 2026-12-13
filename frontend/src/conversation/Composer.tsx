import { ArrowUp } from 'lucide-react';
import { useId, type FormEvent, type KeyboardEvent } from 'react';

export type ModelOption = { id: string; name: string };

type ComposerProps = {
  draft: string;
  model: string;
  models: ModelOption[];
  startsNewSession: boolean;
  answersQuestion: boolean;
  onDraftChange: (value: string) => void;
  onModelChange: (model: string) => void;
  onSubmit: (instruction: string) => void;
};

/** Enter sends and Shift+Enter adds a line. */
export function Composer({ draft, model, models, startsNewSession, answersQuestion, onDraftChange, onModelChange, onSubmit }: ComposerProps) {
  const inputId = useId();
  const submitLabel = startsNewSession ? 'Start task' : 'Send';
  const placeholder = answersQuestion ? 'Or answer in your own words...' : startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...';
  // The agent can have a model that is no longer in the list.
  const options = models.some((option) => option.id === model) ? models : [{ id: model, name: model || 'Provider default' }, ...models];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = draft.trim();
    if (instruction) onSubmit(instruction);
  };

  const submitOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    // Enter also confirms a word in input methods such as Japanese. Safari only says so with the key code.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <form className="conversation-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor={inputId}>What should this agent do next?</label>
      <textarea
        id={inputId}
        className="composer-input"
        rows={2}
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={submitOnEnter}
        placeholder={placeholder}
      />
      <div className="composer-footer">
        <select className="composer-model" aria-label="Model" title="Model, from the next message" value={model} onChange={(event) => onModelChange(event.target.value)}>
          {options.map((option) => <option key={option.id || 'default'} value={option.id}>{option.name}</option>)}
        </select>
        <button className="primary composer-send" type="submit" aria-label={submitLabel} title={`${submitLabel} (Enter)`} disabled={!draft.trim()}><ArrowUp size={17} aria-hidden="true" /></button>
      </div>
    </form>
  );
}
