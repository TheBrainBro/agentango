import type { AgentQuestion } from '../types/canvas';

/** What the user marked so far in one question. */
export type AnswerDraft = { selected: string[]; usesOther: boolean; other: string };

export const emptyAnswer: AnswerDraft = { selected: [], usesOther: false, other: '' };

export function chooseOption(question: AgentQuestion, draft: AnswerDraft, label: string): AnswerDraft {
  if (!question.multiSelect) return { ...draft, selected: [label], usesOther: false };
  const selected = draft.selected.includes(label) ? draft.selected.filter((item) => item !== label) : [...draft.selected, label];
  return { ...draft, selected };
}

export function chooseOther(question: AgentQuestion, draft: AnswerDraft, usesOther: boolean): AnswerDraft {
  return { ...draft, usesOther, selected: question.multiSelect ? draft.selected : [] };
}

/** The answers in the order of the questions, or null while one is missing. */
export function completeAnswers(questions: AgentQuestion[], drafts: AnswerDraft[]): string[][] | null {
  const answers = questions.map((question, index) => {
    const { selected, usesOther, other } = drafts[index] ?? emptyAnswer;
    // In the order of the options, whichever one was marked first.
    const labels = question.options.map((option) => option.label).filter((label) => selected.includes(label));
    if (!usesOther && question.options.length > 0) return labels;
    // "Other" without a text is not an answer yet.
    return other.trim() ? [...labels, other.trim()] : [];
  });
  return answers.every((answer) => answer.length > 0) ? answers : null;
}
