import { useState, type KeyboardEvent } from 'react';

type AgentNameProps = {
  name: string;
  /** The element that shows the name, such as a title. */
  as: 'strong' | 'h1';
  id?: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** Rejects with the reason when the name cannot be used, and the field stays open. */
  onRename: (name: string) => Promise<void>;
};

/** The name of an agent, which a click or the Rename action turns into a field. */
export function AgentName({ name, as: Title, id, editing, onEditingChange, onRename }: AgentNameProps) {
  if (!editing) {
    return (
      <Title id={id} className="agent-name-title">
        <button type="button" className="agent-name-button" title="Rename" onClick={() => onEditingChange(true)}>{name}</button>
      </Title>
    );
  }
  return <NameField name={name} id={id} onDone={() => onEditingChange(false)} onRename={onRename} />;
}

type NameFieldProps = {
  name: string;
  id?: string;
  onDone: () => void;
  onRename: (name: string) => Promise<void>;
};

// Mounted for each edit, so it always starts from the current name.
function NameField({ name, id, onDone, onRename }: NameFieldProps) {
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = id ? `${id}-error` : undefined;

  const save = () => {
    const next = draft.trim();
    if (saving) return;
    if (!next || next === name) {
      onDone();
      return;
    }
    setSaving(true);
    setError(null);
    onRename(next)
      .then(onDone)
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not rename the agent.');
        setSaving(false);
      });
  };

  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      save();
    } else if (event.key === 'Escape') {
      // Only the field closes, not the inspector around it.
      event.stopPropagation();
      onDone();
    }
  };

  return (
    <span className="agent-name-field">
      <input
        id={id}
        aria-label="Agent name"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={draft}
        maxLength={200}
        readOnly={saving}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => { setDraft(event.target.value); setError(null); }}
        onKeyDown={handleKey}
        // Leaving the field keeps the name, unless it was refused: then the reason stays in view.
        onBlur={() => { if (!error) save(); }}
      />
      {error && <small id={errorId} className="agent-name-error" role="alert">{error}</small>}
    </span>
  );
}
