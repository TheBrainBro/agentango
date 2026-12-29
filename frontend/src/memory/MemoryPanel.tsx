import { ExternalLink } from 'lucide-react';

import type { BrainBroCollection } from '../api/contracts';
import type { MemoryChoice, MemoryEditor } from './useMemoryEditor';

export const MEMORY_DOCS_URL = 'https://github.com/TheBrainBro/agentango/blob/develop/docs/memory.md';

const OFF = 'off';
const ALL = 'all';

/** Each collection with the ones it is in, as "Projects / Agentango", in the order of BrainBro. */
export function collectionLabels(collections: BrainBroCollection[]): Map<string, string> {
  const byId = new Map(collections.map((item) => [item.id, item]));
  const label = (item: BrainBroCollection) => {
    const names = [item.name];
    const seen = new Set([item.id]);
    let parent = item.parent ? byId.get(item.parent) : undefined;
    while (parent && !seen.has(parent.id)) {
      names.unshift(parent.name);
      seen.add(parent.id);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return names.join(' / ');
  };
  return new Map(collections.map((item) => [item.id, label(item)]));
}

const valueOf = (choice: MemoryChoice) => (typeof choice === 'string' ? choice : choice.collectionId);

/** Whether the agents of a project use BrainBro, and in which collection. */
export function MemoryPanel({ editor, onOpenSettings }: { editor: MemoryEditor; onOpenSettings?: () => void }) {
  const { saved, choice, setChoice, collections, collectionsError, loadError, error } = editor;

  if (loadError) return <p className="field-error" role="alert">{loadError}</p>;
  if (!saved) return <p className="environments-hint">Loading the memory settings…</p>;

  if (!saved.connected) {
    return (
      <div className="environments-panel memory-panel">
        <div className="environments-notice is-neutral">
          <span>Connect BrainBro in Settings to let the agents of this project search and save notes there.</span>
          {onOpenSettings && <button type="button" onClick={onOpenSettings}>Open Settings</button>}
        </div>
      </div>
    );
  }

  const labels = collectionLabels(collections ?? []);
  const chosen = typeof choice === 'string' ? null : choice;
  // A collection that was chosen before and that BrainBro no longer lists stays visible.
  const missing = chosen && collections && !labels.has(chosen.collectionId) ? chosen : null;

  const change = (value: string) => {
    if (value === OFF || value === ALL) return setChoice(value);
    const found = collections?.find((item) => item.id === value);
    setChoice({ collectionId: value, collectionName: found?.name ?? chosen?.collectionName ?? '' });
  };

  return (
    <div className="environments-panel memory-panel">
      <p className="environments-hint">
        The agents of this project can search and save notes in BrainBro. They read without asking, and anything that
        writes waits for your approval.{' '}
        <a href={MEMORY_DOCS_URL} target="_blank" rel="noreferrer">How it works <ExternalLink size={12} aria-hidden="true" /></a>
      </p>
      <div className="form-field">
        <label htmlFor="memory-choice">Memory</label>
        <select id="memory-choice" value={valueOf(choice)} onChange={(event) => change(event.target.value)} aria-describedby="memory-choice-help">
          <option value={OFF}>Off</option>
          <option value={ALL}>All of BrainBro</option>
          {chosen && !collections && <option value={chosen.collectionId}>{chosen.collectionName}</option>}
          {missing && <option value={missing.collectionId}>{missing.collectionName} (not found)</option>}
          {(collections ?? []).map((item) => <option key={item.id} value={item.id}>{labels.get(item.id)}</option>)}
        </select>
        <small id="memory-choice-help">
          With a collection, the agents are told to keep to it and the collections inside it. It organizes their notes but
          does not stop them from reaching the rest of BrainBro. New conversations use the choice.
        </small>
      </div>
      {collectionsError && <div className="environments-notice is-error" role="alert"><span>{collectionsError}</span></div>}
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  );
}
