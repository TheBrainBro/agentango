import { ArrowUp } from 'lucide-react';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';

import type { ApiCommand, ModelOption } from '../api/contracts';
import { DictationButton, DictationError, DictationStatusLine } from '../dictation/DictationButton';
import type { DictationContext } from '../dictation/engineProtocol';
import { useDictation } from '../dictation/useDictation';
import { PreferencePicker } from '../preferences/PreferencePicker';
import type { AgentPreferences } from '../preferences/preferences';
import { CommandList, commandOptionId } from './CommandList';
import { commandQuery, matchCommands } from './commands';
import { ATTACH_TITLE, AttachedFiles, AttachFilesButton, useAttachments } from './FileAttachments';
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
  /** The files that go with the message. Without `onAttachmentsChange`, it only takes text. */
  attachments?: File[];
  onAttachmentsChange?: (attachments: File[]) => void;
  onDraftChange: (value: string) => void;
  onPreferencesChange: (preferences: AgentPreferences) => void;
  /** `attachments` only when there are some. */
  onSubmit: (instruction: string, attachments?: File[]) => void;
  /** Names that help dictation recognize them: the agent, its project and repository. */
  dictationContext?: DictationContext;
};

const NO_ATTACHMENTS: File[] = [];
const NO_CONTEXT: DictationContext = { title: '', description: '' };

/**
 * Enter sends and Shift+Enter adds a line. With `/`, it offers the commands of the provider.
 * Images, PDFs and text files can be chosen, pasted or dropped, and removed before sending.
 */
export function Composer({ draft, preferences, models, provider, startsNewSession, answersQuestion, loadCommands, attachments = NO_ATTACHMENTS, onAttachmentsChange, onDraftChange, onPreferencesChange, onSubmit, dictationContext = NO_CONTEXT }: ComposerProps) {
  const inputId = useId();
  const listId = useId();
  // An answer to a question is only text.
  const canAttach = onAttachmentsChange !== undefined && !answersQuestion;
  // `rejected` also says why the message cannot be sent with its files.
  const { rejected, setRejected, dragging, attach, remove, paste, dropTarget } = useAttachments({
    attachments,
    onChange: onAttachmentsChange,
    blocked: answersQuestion ? 'Answer the question of the agent before you send files.' : null,
  });
  const [active, setActive] = useState(0);
  const dictation = useDictation({ draft, onDraftChange: (value) => changeDraft(value), context: dictationContext });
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
    // What is still being said would be lost.
    if (dictation.listening) return;
    const instruction = draft.trim();
    if (!instruction && attachments.length === 0) return;
    if (attachments.length === 0) {
      onSubmit(instruction);
    } else if (answersQuestion) {
      setRejected('Answer the question of the agent before you send files.');
    } else if (instruction.startsWith('/')) {
      setRejected('A command cannot have files.');
    } else {
      setRejected(null);
      onSubmit(instruction, attachments);
    }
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
    if (dictation.handleKey(event) || handleListKey(event) || event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    // Enter also confirms a word in input methods such as Japanese. Safari only says so with the key code.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <form
      className={`conversation-composer${dragging ? ' is-dropping' : ''}`}
      onSubmit={submit}
      {...dropTarget}
    >
      {listed && <CommandList id={listId} commands={matches} active={selected} notice={notice} onActiveChange={setActive} onPick={pick} />}
      <AttachedFiles files={attachments} onRemove={remove} />
      {rejected && <p className="composer-rejected" role="alert">{rejected}</p>}
      <DictationError dictation={dictation} />
      <DictationStatusLine dictation={dictation} />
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
        readOnly={dictation.listening}
        placeholder={dictation.phase === 'listening' ? 'Listening…' : placeholder}
      />
      <div className="composer-footer">
        <div className="composer-tools">
        {onAttachmentsChange && (
          <AttachFilesButton
            disabled={!canAttach}
            title={canAttach ? ATTACH_TITLE : 'Answer the question of the agent first'}
            onAttach={attach}
          />
        )}
        <DictationButton dictation={dictation} />
        <PreferencePicker preferences={preferences} models={models} note="From your next message" approvalsNote={approvalsNote} onChange={onPreferencesChange} />
        </div>
        <button className="primary composer-send" type="submit" aria-label={submitLabel} title={`${submitLabel} (Enter)`} disabled={dictation.listening || (!draft.trim() && attachments.length === 0)}><ArrowUp size={17} aria-hidden="true" /></button>
      </div>
    </form>
  );
}

