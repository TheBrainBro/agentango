import { useId } from 'react';

type TaskConversationToggleProps = {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

/** Whether each handoff or review that an agent receives starts a conversation of its own. */
export function TaskConversationToggle({ checked, disabled = false, onChange }: TaskConversationToggleProps) {
  const helpId = useId();
  return (
    <label className="workspace-toggle">
      <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={helpId} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <strong>Start a new conversation for each task</strong>
        <small id={helpId}>
          Each handoff or review it receives starts fresh, so earlier tasks do not fill its context. A task that arrives while it works waits for the turn to end. Messages still join the open conversation.
        </small>
      </span>
    </label>
  );
}
