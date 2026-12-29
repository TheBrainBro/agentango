import { AlertCircle, Repeat, RotateCcw, Send, X } from 'lucide-react';
import type { FormEvent } from 'react';

import { useEscape } from '../menu/useEscape';
import type { AgentNode, RelationshipKind } from '../types/canvas';
import { canCycle, canRepeat, DEFAULT_ROUNDS, describeRelationship, explainCycle, explainDelivery, relationshipIcons, relationshipLabels, relationshipPrompts, type RelationshipDraft } from './relationship';
import { RelationshipScene } from './RelationshipScene';
import { RoundsField } from './RoundsField';

type RelationshipDialogProps = {
  source: AgentNode;
  target: AgentNode;
  draft: RelationshipDraft;
  error: string | null;
  submitting: boolean;
  onChange: (draft: RelationshipDraft) => void;
  onCancel: () => void;
  onCreate: () => void;
};

export function RelationshipDialog({ source, target, draft, error, submitting, onChange, onCancel, onCreate }: RelationshipDialogProps) {
  useEscape(onCancel);

  const repeat = canRepeat(draft.kind) && draft.repeat;
  const rounds = canCycle(draft.kind) && draft.repeat ? draft.maxRounds : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.summary.trim() && !submitting) onCreate();
  };
  return (
    <div className="overlay">
      <section className="dialog relationship-dialog" role="dialog" aria-modal="true" aria-labelledby="relationship-title">
        <header><div><strong id="relationship-title">Connect agents</strong><small>From {source.data.name} to {target.data.name}</small></div><button type="button" aria-label="Cancel relationship" onClick={onCancel}><X size={18} /></button></header>
        <form className="body" onSubmit={submit}>
          <fieldset className="relationship-kinds">
            <legend className="sr-only">Type</legend>
            {(Object.keys(relationshipLabels) as RelationshipKind[]).map((kind) => {
              const Icon = relationshipIcons[kind];
              return (
                <label key={kind}>
                  <input className="sr-only" type="radio" name="relationship-kind" value={kind} checked={draft.kind === kind} onChange={() => onChange({ ...draft, kind })} />
                  <Icon size={17} aria-hidden="true" />
                  {relationshipLabels[kind]}
                </label>
              );
            })}
          </fieldset>
          <div className="relationship-explanation">
            <RelationshipScene kind={draft.kind} source={source} target={target} />
            <p aria-live="polite">{describeRelationship(draft.kind, source.data.name, target.data.name)}</p>
          </div>
          {canRepeat(draft.kind) && (
            <fieldset className={`relationship-repeat ${canCycle(draft.kind) ? 'has-cycle' : ''}`}>
              <legend className="sr-only">When</legend>
              <label>
                <input className="sr-only" type="radio" name="relationship-repeat" checked={repeat && rounds === null} onChange={() => onChange({ ...draft, repeat: true, maxRounds: null })} aria-label={`Every time ${source.data.name} finishes a turn`} />
                <Repeat size={17} aria-hidden="true" />
                <span><strong>Every turn</strong><small>Each time {source.data.name} finishes a turn</small></span>
              </label>
              {canCycle(draft.kind) && (
                <label>
                  <input className="sr-only" type="radio" name="relationship-repeat" checked={rounds !== null} onChange={() => onChange({ ...draft, repeat: true, maxRounds: draft.maxRounds ?? DEFAULT_ROUNDS })} aria-label="Until the work is right" />
                  <RotateCcw size={17} aria-hidden="true" />
                  <span><strong>Until it is right</strong><small>{draft.kind === 'review' ? `Changes go back to ${source.data.name}` : `Only when ${source.data.name} asks for changes`}</small></span>
                </label>
              )}
              <label>
                <input className="sr-only" type="radio" name="relationship-repeat" checked={!draft.repeat} onChange={() => onChange({ ...draft, repeat: false })} aria-label="Only once, now" />
                <Send size={17} aria-hidden="true" />
                <span><strong>Once</strong><small>Only now, with its last turn</small></span>
              </label>
            </fieldset>
          )}
          {rounds !== null && <RoundsField value={rounds} onChange={(maxRounds) => onChange({ ...draft, maxRounds })} />}
          <div className="form-field"><label htmlFor="relationship-summary">{repeat ? 'Instructions' : 'Summary'}</label><textarea id="relationship-summary" autoFocus value={draft.summary} onChange={(event) => onChange({ ...draft, summary: event.target.value })} placeholder={repeat ? `What should ${target.data.name} do each time?` : relationshipPrompts[draft.kind]} /></div>
          {!repeat && <div className="form-field"><label htmlFor="relationship-artifacts">Artifact references</label><input id="relationship-artifacts" value={draft.artifacts} onChange={(event) => onChange({ ...draft, artifacts: event.target.value })} placeholder="plan.md, implementation.diff" /><small>Optional, separated by commas. The branch and the last turn of {source.data.name} go with a handoff or a review.</small></div>}
          <p className="simulation-note">{rounds !== null && canCycle(draft.kind) ? explainCycle(draft.kind, source.data.name, target.data.name, rounds) : explainDelivery(draft.kind, target.data.name, source.data.name, repeat)}</p>
          {error && <p className="relationship-error" role="alert"><AlertCircle size={15} />{error}</p>}
          <div className="dialog-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="primary" type="submit" disabled={!draft.summary.trim() || submitting}>{draft.kind === 'dependency' ? 'Add to canvas' : repeat ? 'Create' : 'Send'}</button></div>
        </form>
      </section>
    </div>
  );
}
