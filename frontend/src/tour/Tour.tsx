import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { grow, placeCard, visiblePart, type Box, type Point } from './placement';
import type { TourStep } from './steps';

type Props = {
  steps: TourStep[];
  onClose: () => void;
};

type Layout = { reachable: number[]; target: Box | null; card: Point };

const SPOTLIGHT_PADDING = 6;
const FALLBACK_CARD = { width: 320, height: 170 };

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** The first element of the step that the window shows, as the part of it on screen. */
function targetOf(step: TourStep): Box | null {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${step.target}"]`)) {
    const { top, left, width, height } = element.getBoundingClientRect();
    const box = visiblePart({ top, left, width, height }, viewportSize());
    if (box) return box;
  }
  return null;
}

/**
 * The steps whose element is on screen: the others, like the agent card of a project without
 * agents, are skipped. When none is, every step shows, without pointing at anything.
 */
function reachableSteps(steps: TourStep[]): number[] {
  const present = steps.flatMap((step, index) => (targetOf(step) ? [index] : []));
  return present.length > 0 ? present : steps.map((_, index) => index);
}

export function Tour({ steps, onClose }: Props) {
  const [index, setIndex] = useState(() => reachableSteps(steps)[0] ?? 0);
  const [layout, setLayout] = useState<Layout | null>(null);
  // Grows when the window changes, so the spotlight and the card move with their element.
  const [revision, setRevision] = useState(0);
  const cardRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const next = useCallback(() => {
    const following = reachableSteps(steps).find((candidate) => candidate > index);
    if (following === undefined) onClose();
    else setIndex(following);
  }, [index, onClose, steps]);

  const back = useCallback(() => {
    const previous = reachableSteps(steps).filter((candidate) => candidate < index).at(-1);
    if (previous !== undefined) setIndex(previous);
  }, [index, steps]);

  useEffect(() => {
    const remeasure = () => setRevision((value) => value + 1);
    window.addEventListener('resize', remeasure);
    window.addEventListener('scroll', remeasure, true);
    return () => {
      window.removeEventListener('resize', remeasure);
      window.removeEventListener('scroll', remeasure, true);
    };
  }, []);

  useLayoutEffect(() => {
    const step = steps[index];
    const found = step ? targetOf(step) : null;
    const target = found ? visiblePart(grow(found, SPOTLIGHT_PADDING), viewportSize()) : null;
    const measured = cardRef.current?.getBoundingClientRect();
    const card = measured && measured.width > 0 ? { width: measured.width, height: measured.height } : FALLBACK_CARD;
    setLayout({ reachable: reachableSteps(steps), target, card: placeCard(target, card, viewportSize()) });
  }, [index, revision, steps]);

  // The focus goes back where it was when the tour closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    nextRef.current?.focus();
  }, [index]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        // Only the tour closes, not a dialog or the inspector behind it.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        next();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        back();
      } else if (event.key === 'Tab' && cardRef.current) {
        // The focus stays in the card while the rest of the interface is covered.
        const buttons = [...cardRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if (buttons.length === 0) return;
        const position = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const following = event.shiftKey ? (position <= 0 ? buttons.length - 1 : position - 1) : (position + 1) % buttons.length;
        event.preventDefault();
        buttons[following]?.focus();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [back, next, onClose]);

  const step = steps[index];
  if (!step) return null;
  const reachable = layout?.reachable ?? [index];
  const position = Math.max(reachable.indexOf(index), 0);
  const isFirst = !reachable.some((candidate) => candidate < index);
  const isLast = !reachable.some((candidate) => candidate > index);

  return (
    <div className={`tour ${layout?.target ? '' : 'has-no-target'}`}>
      {layout?.target && (
        <div
          className="tour-spotlight"
          data-testid="tour-spotlight"
          style={{ top: layout.target.top, left: layout.target.left, width: layout.target.width, height: layout.target.height }}
        />
      )}
      <section
        ref={cardRef}
        className="dialog tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={layout ? { top: layout.card.top, left: layout.card.left } : { visibility: 'hidden' }}
      >
        <small className="tour-count">{position + 1} of {reachable.length}</small>
        <strong id="tour-title">{step.title}</strong>
        <p id="tour-text">{step.text}</p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onClose}>Skip</button>
          <button type="button" onClick={back} disabled={isFirst}>Back</button>
          <button ref={nextRef} type="button" className="primary" onClick={next}>{isLast ? 'Done' : 'Next'}</button>
        </div>
      </section>
    </div>
  );
}
