import { ArrowUp } from 'lucide-react';
import { useId, type FormEvent, type KeyboardEvent } from 'react';

import type { ModelOption } from '../api/contracts';
import { PreferencePicker } from '../preferences/PreferencePicker';
import type { AgentPreferences } from '../preferences/preferences';

type ComposerProps = {
  draft: string;
  preferences: AgentPreferences;
  models: ModelOption[];
  provider: string;
  startsNewSession: boolean;
  answersQuestion: boolean;
  onDraftChange: (value: string) => void;
  onPreferencesChange: (preferences: AgentPreferences) => void;
  onSubmit: (instruction: string) => void;
};

/** Enter sends and Shift+Enter adds a line. */
export function Composer({ draft, preferences, models, provider, startsNewSession, answersQuestion, onDraftChange, onPreferencesChange, onSubmit }: ComposerProps) {
  const inputId = useId();
  const submitLabel = startsNewSession ? 'Start task' : 'Send';
  const placeholder = answersQuestion ? 'Or answer in your own words...' : startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...';

  // Claude Code can change them in the middle of a task, and Codex only between messages.
  const approvalsNote = provider === 'Claude Code' ? 'Right away, also during a task' : undefined;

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
        <PreferencePicker preferences={preferences} models={models} note="From your next message" approvalsNote={approvalsNote} onChange={onPreferencesChange} />
        <button className="primary composer-send" type="submit" aria-label={submitLabel} title={`${submitLabel} (Enter)`} disabled={!draft.trim()}><ArrowUp size={17} aria-hidden="true" /></button>
      </div>
    </form>
  );
}
