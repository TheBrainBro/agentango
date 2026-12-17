import { useId, useState, type FormEvent, type Ref } from 'react';

import type { AgentAction, AgentQuestion } from '../types/canvas';
import { chooseOption, chooseOther, completeAnswers, emptyAnswer, type AnswerDraft } from './answers';

export type QuestionReply = { resolution: 'answered'; answers: string[][] } | { resolution: 'skipped' };

type PendingQuestionProps = {
  action: AgentAction;
  drafts: AnswerDraft[];
  highlighted: boolean;
  ref?: Ref<HTMLFormElement>;
  onDraftsChange: (drafts: AnswerDraft[]) => void;
  /** Resolves to whether the reply was accepted. */
  onResolve: (reply: QuestionReply) => Promise<boolean>;
};

export function PendingQuestion({ action, drafts, highlighted, ref, onDraftsChange, onResolve }: PendingQuestionProps) {
  // The reply on its way, if there is one.
  const [sending, setSending] = useState<QuestionReply['resolution'] | null>(null);
  const questions = action.questions ?? [];
  const answers = completeAnswers(questions, drafts);

  const resolve = (reply: QuestionReply) => {
    setSending(reply.resolution);
    // Once accepted, the card goes away: a second reply would fail.
    void onResolve(reply).then((accepted) => { if (!accepted) setSending(null); });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (answers && sending === null) resolve({ resolution: 'answered', answers });
  };

  return (
    <form ref={ref} className={`pending-approval pending-question ${highlighted ? 'highlighted' : ''}`} aria-label="Question from the agent" onSubmit={submit}>
      <div className="question-list">
        {questions.map((question, index) => (
          <QuestionFields
            key={index}
            question={question}
            draft={drafts[index] ?? emptyAnswer}
            onChange={(draft) => onDraftsChange(questions.map((_, position) => position === index ? draft : drafts[position] ?? emptyAnswer))}
          />
        ))}
      </div>
      <div className="pending-approval-actions">
        <button type="button" title="The agent continues with its own judgement" disabled={sending !== null} onClick={() => resolve({ resolution: 'skipped' })}>{sending === 'skipped' ? 'Skipping…' : 'Skip'}</button>
        <button type="submit" className="primary" disabled={!answers || sending !== null}>{sending === 'answered' ? 'Answering…' : 'Send answer'}</button>
      </div>
    </form>
  );
}

function QuestionFields({ question, draft, onChange }: { question: AgentQuestion; draft: AnswerDraft; onChange: (draft: AnswerDraft) => void }) {
  const name = useId();
  const type = question.multiSelect ? 'checkbox' : 'radio';
  const hasOptions = question.options.length > 0;
  return (
    <fieldset className="question-fields">
      <legend>{question.question}</legend>
      {question.multiSelect && <small>Choose one or more.</small>}
      {question.options.map((option) => (
        <label key={option.label} className="question-option">
          <input type={type} name={name} checked={draft.selected.includes(option.label)} onChange={() => onChange(chooseOption(question, draft, option.label))} />
          <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
        </label>
      ))}
      {question.allowOther && (
        <div className="question-option">
          {hasOptions && <input type={type} name={name} aria-label="Other" checked={draft.usesOther} onChange={(event) => onChange(chooseOther(question, draft, event.target.checked))} />}
          <input
            type={question.isSecret ? 'password' : 'text'}
            autoComplete="off"
            aria-label={hasOptions ? 'Your own answer' : question.question}
            placeholder={hasOptions ? 'Other...' : 'Your answer...'}
            value={draft.other}
            onChange={(event) => onChange({ ...chooseOther(question, draft, event.target.value !== '' || draft.usesOther), other: event.target.value })}
          />
        </div>
      )}
    </fieldset>
  );
}
