import { ArrowRight, Check, Copy, FileUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { addEnvironment, addTransition, isProtected, line, removeEnvironment, type EditorGraph, type EditorTransition } from './draft';
import type { EnvironmentEditor } from './useEnvironmentEditor';

type EnvironmentsPanelProps = {
  editor: EnvironmentEditor;
  /** Why the environments file of the codebase cannot be looked for now. */
  folderNote?: string;
};

/** The environments of a project, the branch of each one and the promotions between them. */
export function EnvironmentsPanel({ editor, folderNote }: EnvironmentsPanelProps) {
  const { graph, version, protectedBranches, suggestions, notice, loadError, error, change, applySuggestion, importFile, copyYaml, markSeen } = editor;
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { markSeen(); }, [markSeen]);

  if (loadError) return <p className="field-error" role="alert">{loadError}</p>;
  if (!graph) return <p className="changes-note">Loading the environments…</p>;

  return (
    <div className="environments-form">
      <p className="changes-note">{version === null ? 'Not set up yet.' : `Version ${version}. Saving a change creates version ${version + 1}.`}</p>
      {folderNote && <p className="changes-note">{folderNote}</p>}
      {notice?.kind === 'loaded' && (
        <p className="environments-notice" role="status">Loaded from {notice.suggestion.label}. Save to use it.</p>
      )}
      {notice?.kind === 'differs' && (
        <p className="environments-notice" role="status">
          {notice.suggestion.label} differs from the saved version.
          <button type="button" onClick={() => applySuggestion(notice.suggestion)}>Load it</button>
        </p>
      )}

      <section className="environments-section" aria-labelledby="environments-start">
        <span id="environments-start" className="section-eyebrow">Start from</span>
        <div className="environment-suggestions">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.id}
              type="button"
              className="environment-suggestion"
              disabled={!suggestion.graph}
              title={suggestion.problem ?? suggestion.description}
              onClick={() => applySuggestion(suggestion)}
            >
              <strong>{suggestion.label}</strong>
              <small>{suggestion.problem ?? suggestion.description}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="environments-section" aria-labelledby="environments-list">
        <span id="environments-list" className="section-eyebrow">Environments</span>
        {graph.environments.length === 0 && <p className="changes-note">No environments yet. Start from a flow above, or add them one by one.</p>}
        <ul className="environment-rows">
          {graph.environments.map((environment, index) => (
            <li key={environment.id} className="environment-row">
              <input
                aria-label={`Name of environment ${index + 1}`}
                value={environment.name}
                placeholder="Staging"
                onChange={(event) => change({ ...graph, environments: graph.environments.map((item) => item.id === environment.id ? { ...item, name: event.target.value } : item) })}
              />
              <input
                aria-label={`Branch of environment ${index + 1}`}
                className="environment-branch"
                value={environment.branch}
                placeholder="staging"
                spellCheck={false}
                onChange={(event) => change({ ...graph, environments: graph.environments.map((item) => item.id === environment.id ? { ...item, branch: event.target.value } : item) })}
              />
              <button type="button" className="icon-button" aria-label={`Remove ${environment.name || `environment ${index + 1}`}`} title="Remove it and its promotions" onClick={() => change(removeEnvironment(graph, environment.id))}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="environments-add" onClick={() => change(addEnvironment(graph))}><Plus size={14} /> Add environment</button>
      </section>

      <section className="environments-section" aria-labelledby="environments-promotions">
        <span id="environments-promotions" className="section-eyebrow">Promotions</span>
        {graph.transitions.length === 0 && (
          <p className="changes-note">{graph.environments.length === 1 ? 'With one environment, work merges straight to its branch: trunk-based.' : 'No promotions yet.'}</p>
        )}
        <ul className="environment-rows">
          {graph.transitions.map((transition, index) => (
            <TransitionRow
              key={transition.id}
              index={index}
              graph={graph}
              transition={transition}
              locked={isProtected(graph, transition, protectedBranches)}
              onChange={(next) => change({ ...graph, transitions: graph.transitions.map((item) => item.id === transition.id ? next : item) })}
              onRemove={() => change({ ...graph, transitions: graph.transitions.filter((item) => item.id !== transition.id) })}
            />
          ))}
        </ul>
        {graph.environments.length > 1 && (
          <button type="button" className="environments-add" onClick={() => change(addTransition(graph))}><Plus size={14} /> Add promotion</button>
        )}
        <FlowPreview graph={graph} />
      </section>

      <section className="environments-section" aria-labelledby="environments-yaml">
        <span id="environments-yaml" className="section-eyebrow">YAML</span>
        <small className="changes-note">Keep the file in your codebase at <code>.agentango/environments.yml</code> to version it with Git. Agentango finds it there.</small>
        <div className="environments-yaml-actions">
          <input
            ref={fileInput}
            type="file"
            accept=".yml,.yaml"
            hidden
            aria-label="YAML file to import"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void importFile(file);
            }}
          />
          <button type="button" onClick={() => fileInput.current?.click()}><FileUp size={14} /> Import a YAML file</button>
          {version !== null && (
            <button type="button" onClick={() => void copyYaml().then(setCopied)}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy saved YAML'}</button>
          )}
        </div>
      </section>

      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  );
}

type TransitionRowProps = {
  index: number;
  graph: EditorGraph;
  transition: EditorTransition;
  /** Its target is a protected branch, so it always needs approval. */
  locked: boolean;
  onChange: (transition: EditorTransition) => void;
  onRemove: () => void;
};

function TransitionRow({ index, graph, transition, locked, onChange, onRemove }: TransitionRowProps) {
  const options = graph.environments.map((environment, position) => (
    <option key={environment.id} value={environment.id}>{environment.name || `Environment ${position + 1}`}</option>
  ));
  return (
    <li className="environment-row">
      <select aria-label={`Promotion ${index + 1} from`} value={transition.from} onChange={(event) => onChange({ ...transition, from: event.target.value })}>{options}</select>
      <ArrowRight size={14} aria-hidden="true" />
      <select aria-label={`Promotion ${index + 1} to`} value={transition.to} onChange={(event) => onChange({ ...transition, to: event.target.value })}>{options}</select>
      <label className="environment-approval" title={locked ? 'Promotions to this branch always need your approval.' : undefined}>
        <input type="checkbox" checked={locked || transition.requiresApproval} disabled={locked} onChange={(event) => onChange({ ...transition, requiresApproval: event.target.checked })} />
        Needs approval
      </label>
      <button type="button" className="icon-button" aria-label={`Remove promotion ${index + 1}`} onClick={onRemove}><Trash2 size={14} /></button>
    </li>
  );
}

function FlowPreview({ graph }: { graph: EditorGraph }) {
  const ordered = line(graph);
  if (!ordered || ordered.length < 2) return null;
  return (
    <ol className="environment-flow" aria-label="Flow">
      {ordered.map((environment, index) => (
        <li key={environment.id}>
          {index > 0 && <ArrowRight size={12} aria-hidden="true" />}
          <span>{environment.name || '…'}</span> <code>{environment.branch || '…'}</code>
        </li>
      ))}
    </ol>
  );
}
