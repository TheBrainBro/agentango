import { AlertCircle, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';
import { useEscape } from '../menu/useEscape';
import type { AgentNode } from '../types/canvas';
import type { Relationship } from '../types/coordination';
import { groupFrom } from './group';
import { GroupPreview } from './GroupPreview';

type SaveTemplateDialogProps = {
  api: AgentangoApi;
  /** The ones that the user selected, all of one project. */
  agents: AgentNode[];
  relationships: Relationship[];
  onSaved: (name: string) => void;
  onCancel: () => void;
};

export function SaveTemplateDialog({ api, agents, relationships, onSaved, onCancel }: SaveTemplateDialogProps) {
  useEscape(onCancel);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const group = groupFrom(agents, relationships);
  const complete = name.trim() !== '' && group.agents.length > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveTemplate({ name: name.trim(), description: description.trim(), ...group });
      onSaved(name.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The template could not be saved.');
      setSaving(false);
    }
  };

  return (
    <div className="overlay">
      <section className="dialog template-dialog is-saving" role="dialog" aria-modal="true" aria-labelledby="save-template-title">
        <header>
          <div><strong id="save-template-title">Save as template</strong><small>To create the same group again, in any project.</small></div>
          <button type="button" aria-label="Close" onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body" onSubmit={(event) => void submit(event)}>
          <div className="template-saved-preview">
            <GroupPreview {...group} />
          </div>
          <div className="form-field"><label htmlFor="save-template-name">Name</label><input id="save-template-name" autoFocus maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder="Feature with two reviewers" /></div>
          <div className="form-field"><label htmlFor="save-template-description">Description <span className="field-optional">(optional)</span></label><input id="save-template-description" maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
          <p className="simulation-note">It keeps their names, providers and models, and the arrows between them that last, with their instructions. Not their conversations, branches or project.</p>
          {error && <p className="relationship-error" role="alert"><AlertCircle size={15} />{error}</p>}
          <div className="dialog-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="primary" type="submit" disabled={!complete || saving}>Save template</button></div>
        </form>
      </section>
    </div>
  );
}
