import { CircleCheck, CircleMinus, CircleX, Clock } from 'lucide-react';

import type { CheckRun } from '../api/contracts';

const checksSummary = { passing: 'All checks pass', failing: 'Some checks fail', pending: 'Checks are running', none: 'No checks' } as const;

export function Checks({ state, runs }: { state: keyof typeof checksSummary; runs: CheckRun[] }) {
  return (
    <div className="checks">
      <strong className={`checks-summary is-${state}`}>{checksSummary[state]}</strong>
      {runs.length > 0 && (
        <ul className="checks-list">
          {runs.map((run, index) => (
            <li key={`${run.name}-${index}`} className={`is-${run.state}`}>
              <CheckIcon state={run.state} />
              {run.url ? <a href={run.url} target="_blank" rel="noreferrer">{run.name}</a> : <span>{run.name}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CheckIcon({ state }: { state: CheckRun['state'] }) {
  const label = { passing: 'Passed', failing: 'Failed', pending: 'Running', skipped: 'Skipped' }[state];
  const Icon = { passing: CircleCheck, failing: CircleX, pending: Clock, skipped: CircleMinus }[state];
  return <Icon size={14} aria-label={label} />;
}
