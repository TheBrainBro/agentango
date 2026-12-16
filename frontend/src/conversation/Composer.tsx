import { ArrowUp, ImagePlus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';

import type { ApiCommand, ModelOption } from '../api/contracts';
import { PreferencePicker } from '../preferences/PreferencePicker';
import type { AgentPreferences } from '../preferences/preferences';
import { addAttachments, IMAGE_TYPES } from './attachments';
import { CommandList, commandOptionId } from './CommandList';
import { commandQuery, matchCommands } from './commands';
import { useCommands } from './useCommands';

type ComposerProps = {
  draft: string;
  preferences: AgentPreferences;
  models: ModelOption[];
  provider: string;
  startsNewSession: boolean;
  answersQuestion: boolean;
  /** Only for a provider that has commands. */
  loadCommands?: () => Promise<ApiCommand[]>;
  /** The images that go with the message. Without `onAttachmentsChange`, it only takes text. */
  attachments?: File[];
  onAttachmentsChange?: (attachments: File[]) => void;
  onDraftChange: (value: string) => void;
  onPreferencesChange: (preferences: AgentPreferences) => void;
  /** `attachments` only when there are some. */
  onSubmit: (instruction: string, attachments?: File[]) => void;
};

const NO_ATTACHMENTS: File[] = [];

/**
 * Enter sends and Shift+Enter adds a line. With `/`, it offers the commands of the provider.
 * Images can be chosen, pasted or dropped, and removed before sending.
 */
export function Composer({ draft, preferences, models, provider, startsNewSession, answersQuestion, loadCommands, attachments = NO_ATTACHMENTS, onAttachmentsChange, onDraftChange, onPreferencesChange, onSubmit }: ComposerProps) {
  const inputId = useId();
  const listId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  // Why the last files could not be added, or why the message cannot be sent with its images.
  const [rejected, setRejected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // An answer to a question is only text.
  const canAttach = onAttachmentsChange !== undefined && !answersQuestion;
  const [active, setActive] = useState(0);
  // The text for which the user closed the list.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const query = loadCommands ? commandQuery(draft) : null;
  const open = query !== null && dismissed !== draft;
  const { commands, failed } = useCommands(loadCommands, open);
  const matches = open && commands ? matchCommands(commands, query) : [];
  // The list can get shorter when it is read again.
  const selected = Math.min(active, matches.length - 1);
  const notice = commands ? null : failed ? 'The commands could not be loaded.' : 'Loading the commands…';
  const listed = open && (matches.length > 0 || notice !== null);
  const submitLabel = startsNewSession ? 'Start task' : 'Send';
  const placeholder = answersQuestion ? 'Or answer in your own words...' : startsNewSession ? 'Describe the next task...' : 'Add context or ask for the next step...';

  // Claude Code can change them in the middle of a task, and Codex only between messages.
  const approvalsNote = provider === 'Claude Code' ? 'Right away, also during a task' : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = draft.trim();
    if (!instruction && attachments.length === 0) return;
    if (attachments.length === 0) {
      onSubmit(instruction);
    } else if (answersQuestion) {
      setRejected('Answer the question of the agent before you send images.');
    } else if (instruction.startsWith('/')) {
      setRejected('A command cannot have images.');
    } else {
      setRejected(null);
      onSubmit(instruction, attachments);
    }
  };

  const attach = (files: File[]) => {
    if (!onAttachmentsChange || files.length === 0) return;
    if (!canAttach) {
      setRejected('Answer the question of the agent before you send images.');
      return;
    }
    const result = addAttachments(attachments, files);
    setRejected(result.rejected);
    if (result.attachments.length !== attachments.length) onAttachmentsChange(result.attachments);
  };

  const remove = (index: number) => {
    setRejected(null);
    onAttachmentsChange?.(attachments.filter((_, position) => position !== index));
  };

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files);
    // Text that comes with an image, such as its name, is not pasted.
    if (files.length === 0 || !onAttachmentsChange) return;
    event.preventDefault();
    attach(files);
  };

  const carriesFiles = (event: DragEvent) => onAttachmentsChange !== undefined && event.dataTransfer.types.includes('Files');

  const dragOver = (event: DragEvent<HTMLFormElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    setDragging(true);
  };

  const drop = (event: DragEvent<HTMLFormElement>) => {
    setDragging(false);
    if (!carriesFiles(event)) return;
    event.preventDefault();
    attach(Array.from(event.dataTransfer.files));
  };

  const changeDraft = (value: string) => {
    setActive(0);
    setDismissed(null);
    onDraftChange(value);
  };

  const pick = (command: ApiCommand) => changeDraft(`/${command.name} `);

  /** Returns whether the list used the key. */
  const handleListKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!listed || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') {
      // It would also close the inspector.
      event.stopPropagation();
      setDismissed(draft);
      return true;
    }
    if (matches.length === 0) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((selected + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
      return true;
    }
    const command = matches[selected];
    const picks = (event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey;
    // Enter sends a command that is already complete.
    if (!picks || (event.key === 'Enter' && draft === `/${command.name}`)) return false;
    event.preventDefault();
    pick(command);
    return true;
  };

  const submitOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (handleListKey(event) || event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    // Enter also confirms a word in input methods such as Japanese. Safari only says so with the key code.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <form
      className={`conversation-composer${dragging ? ' is-dropping' : ''}`}
      onSubmit={submit}
      onDragOver={dragOver}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={drop}
    >
      {listed && <CommandList id={listId} commands={matches} active={selected} notice={notice} onActiveChange={setActive} onPick={pick} />}
      {attachments.length > 0 && (
        <ul className="composer-attachments" aria-label="Attached images">
          {attachments.map((file, index) => <AttachedImage key={`${file.name}-${file.size}-${file.lastModified}-${index}`} file={file} onRemove={() => remove(index)} />)}
        </ul>
      )}
      {rejected && <p className="composer-rejected" role="alert">{rejected}</p>}
      <label className="sr-only" htmlFor={inputId}>What should this agent do next?</label>
      <textarea
        id={inputId}
        className="composer-input"
        rows={2}
        value={draft}
        onChange={(event) => changeDraft(event.target.value)}
        onBlur={() => setDismissed(draft)}
        aria-autocomplete={loadCommands ? 'list' : undefined}
        aria-controls={listed ? listId : undefined}
        aria-activedescendant={matches.length > 0 ? commandOptionId(listId, selected) : undefined}
        onKeyDown={submitOnEnter}
        onPaste={paste}
        placeholder={placeholder}
      />
      <div className="composer-footer">
        <div className="composer-tools">
        {onAttachmentsChange && (
          <>
            <input
              ref={fileInput}
              className="sr-only"
              type="file"
              accept={IMAGE_TYPES.join(',')}
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                attach(Array.from(event.target.files ?? []));
                // The same image can be chosen again after removing it.
                event.target.value = '';
              }}
            />
            <button
              className="composer-attach"
              type="button"
              aria-label="Attach images"
              title={canAttach ? 'Attach images. You can also paste or drop them.' : 'Answer the question of the agent first'}
              disabled={!canAttach}
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus size={16} aria-hidden="true" />
            </button>
          </>
        )}
        <PreferencePicker preferences={preferences} models={models} note="From your next message" approvalsNote={approvalsNote} onChange={onPreferencesChange} />
        </div>
        <button className="primary composer-send" type="submit" aria-label={submitLabel} title={`${submitLabel} (Enter)`} disabled={!draft.trim() && attachments.length === 0}><ArrowUp size={17} aria-hidden="true" /></button>
      </div>
    </form>
  );
}

function AttachedImage({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return (
    <li className="composer-attachment" title={file.name}>
      {url && <img src={url} alt={file.name} />}
      <button className="composer-attachment-remove" type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}><X size={12} aria-hidden="true" /></button>
    </li>
  );
}
