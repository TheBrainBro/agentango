import { useId } from 'react';

import { presentContextUsage } from '../runtime/presentation';
import type { ContextPresentation } from '../runtime/presentation';
import type { AgentData } from '../types/canvas';

const RING_SIZE = 14;
const RING_STROKE = 2;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** How full the context of the open conversation is, in one line. The tokens, and what to do when it
 * is almost full, show on hover and on keyboard focus, and screen readers read them with it. */
export function ContextUsage({ data }: { data: AgentData }) {
  const tipId = useId();
  const context = presentContextUsage(data);
  if (!context) return null;
  return (
    <span className={`context-usage${context.almostFull ? ' almost-full' : ''}`}>
      <span className="context-usage-label" tabIndex={0} aria-describedby={tipId}><ContextRing context={context} /> {context.label}</span>
      <span className="context-usage-tip" id={tipId} role="tooltip">
        {context.detail}
        {context.hint && <> {context.hint}</>}
      </span>
    </span>
  );
}

/** A ring that fills clockwise from the top as the context fills, and changes color near the limit. */
function ContextRing({ context }: { context: ContextPresentation }) {
  const center = RING_SIZE / 2;
  return (
    <svg className={`context-ring is-${context.level}`} width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true" data-testid="context-ring">
      <circle className="context-ring-track" cx={center} cy={center} r={RING_RADIUS} strokeWidth={RING_STROKE} />
      {context.fill !== null && (
        <circle
          className="context-ring-fill"
          cx={center}
          cy={center}
          r={RING_RADIUS}
          strokeWidth={RING_STROKE}
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - context.fill)}
          transform={`rotate(-90 ${center} ${center})`}
        />
      )}
    </svg>
  );
}
