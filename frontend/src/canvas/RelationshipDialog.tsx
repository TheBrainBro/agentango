import { AlertCircle, X } from 'lucide-react';
import type { FormEvent } from 'react';

import type { AgentNode, RelationshipKind } from '../types/canvas';
import { relationshipLabels, type RelationshipDraft } from './relationship';

type RelationshipDialogProps = {
  source: AgentNode;
  target: AgentNode;
  draft: RelationshipDraft;
  error: string | null;
  onChange: (draft: RelationshipDraft) => void;
  onCancel: () => void;
  onCreate: () => void;
};

export function RelationshipDialog({ source, target, draft, error, onChange, onCancel, onCreate }: RelationshipDialogProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.summary.trim()) onCreate();
  };
  return (
    <div className="overlay">
      <section className="dialog relationship-dialog" role="dialog" aria-modal="true" aria-labelledby="relationship-title">
        <header><div><strong id="relationship-title">Create relationship</strong><small>{source.data.name} to {target.data.name}</small></div><button aria-label="Cancel relationship" onClick={onCancel}><X size={18} /></button></header>
        <form className="body" onSubmit={submit}>
          <div className="form-field"><label htmlFor="relationship-kind">Type</label><select id="relationship-kind" value={draft.kind} onChange={(event) => onChange({ ...draft, kind: event.target.value as RelationshipKind })}>{Object.entries(relationshipLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <div className="form-field"><label htmlFor="relationship-summary">Summary</label><textarea id="relationship-summary" autoFocus value={draft.summary} onChange={(event) => onChange({ ...draft, summary: event.target.value })} placeholder="Describe the message, dependency or expected action" /></div>
          <div className="form-field"><label htmlFor="relationship-artifacts">Artifact references</label><input id="relationship-artifacts" value={draft.artifacts} onChange={(event) => onChange({ ...draft, artifacts: event.target.value })} placeholder="plan.md, implementation.diff" /><small>Optional, comma-separated local references.</small></div>
          {error && <p className="relationship-error" role="alert"><AlertCircle size={15} />{error}</p>}
          <div className="dialog-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="primary" type="submit" disabled={!draft.summary.trim()}>Create {relationshipLabels[draft.kind].toLowerCase()}</button></div>
        </form>
      </section>
    </div>
  );
}
