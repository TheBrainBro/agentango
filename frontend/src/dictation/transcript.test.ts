import { describe, expect, it } from 'vitest';

import { applyEvents, EMPTY_TRANSCRIPT, transcriptText, withSpokenText, type SpokenWord } from './transcript';

const word = (text: string, join = false): SpokenWord => ({ text, start: 0, end: 0, ...(join ? { join } : {}) });

describe('transcript', () => {
  it('shows the partial words after the final ones, replacing the previous partial', () => {
    let transcript = applyEvents(EMPTY_TRANSCRIPT, [{ type: 'commit', words: [word('Review'), word('the')] }]);
    transcript = applyEvents(transcript, [{ type: 'partial', open: [word('open')], tail: [word('issue')] }]);
    transcript = applyEvents(transcript, [{ type: 'partial', open: [word('open')], tail: [word('issues.')] }]);

    expect(transcriptText(transcript)).toBe('Review the open issues.');
  });

  it('drops the partial once its words are final', () => {
    const transcript = applyEvents(EMPTY_TRANSCRIPT, [
      { type: 'partial', open: [word('Run')], tail: [word('make')] },
      { type: 'commit', words: [word('Run'), word('make'), word('check.')] },
      { type: 'eou', at: 1.2, p: 0.9 },
    ]);

    expect(transcriptText(transcript)).toBe('Run make check.');
  });

  it('takes the whole text again when the last pass replaces it', () => {
    const heard = applyEvents(EMPTY_TRANSCRIPT, [{ type: 'commit', words: [word('Revue'), word('it')] }]);

    expect(transcriptText(applyEvents(heard, [{ type: 'replace', words: [word('Review'), word('it.')] }]))).toBe('Review it.');
  });

  it('joins the words that say so without a space', () => {
    expect(transcriptText({ committed: [word('pull'), word('-request', true)], partial: [] })).toBe('pull-request');
  });

  it('keeps the same transcript when nothing changes', () => {
    expect(applyEvents(EMPTY_TRANSCRIPT, [{ type: 'eou', at: 1, p: 0.2 }])).toBe(EMPTY_TRANSCRIPT);
  });

  it('puts what was said after the draft, with one space', () => {
    expect(withSpokenText('', 'Hello.')).toBe('Hello.');
    expect(withSpokenText('Check this.', 'Then push.')).toBe('Check this. Then push.');
    expect(withSpokenText('First line\n', 'second')).toBe('First line\nsecond');
    expect(withSpokenText('Keep it', '')).toBe('Keep it');
  });
});
