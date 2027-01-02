/** What TinyASR hears, as its events say it. Times are in seconds. */
export type SpokenWord = { text: string; start: number; end: number; join?: boolean };
export type RecognitionEvent =
  | { type: 'commit'; words: SpokenWord[] }
  | { type: 'replace'; words: SpokenWord[] }
  | { type: 'partial'; open: SpokenWord[]; tail: SpokenWord[] }
  | { type: 'eou'; at: number; p: number };

/** The final words, and the ones that may still change. */
export type Transcript = { committed: SpokenWord[]; partial: SpokenWord[] };

export const EMPTY_TRANSCRIPT: Transcript = { committed: [], partial: [] };

export function applyEvents(transcript: Transcript, events: RecognitionEvent[]): Transcript {
  let { committed, partial } = transcript;
  for (const event of events) {
    if (event.type === 'commit') {
      committed = [...committed, ...event.words];
      // The words of the partial that became final.
      partial = [];
    } else if (event.type === 'replace') {
      committed = event.words;
      partial = [];
    } else if (event.type === 'partial') {
      partial = [...event.open, ...event.tail];
    }
  }
  return committed === transcript.committed && partial === transcript.partial ? transcript : { committed, partial };
}

export function wordsText(words: SpokenWord[]): string {
  return words.reduce((text, word, index) => (index === 0 || word.join ? text + word.text : `${text} ${word.text}`), '').trim();
}

export function transcriptText({ committed, partial }: Transcript): string {
  return wordsText([...committed, ...partial]);
}

/** The draft with what was said after it, on the same line. */
export function withSpokenText(draft: string, spoken: string): string {
  if (!spoken) return draft;
  if (!draft || /\s$/.test(draft)) return draft + spoken;
  return `${draft} ${spoken}`;
}
