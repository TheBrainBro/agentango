import { ArrowRight, Check, Copy, FileUp, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';
import type { EnvironmentGraphSuggestion } from '../api/contracts';
import { useEscape } from '../menu/useEscape';
import { addEnvironment, addTransition, EMPTY_GRAPH, fromDraft, fromSaved, isProtected, line, removeEnvironment, toDraft, type EditorGraph, type EditorTransition } from './draft';

export type EnvironmentsApi = Pick<AgentangoApi, 'activeEnvironmentGraph' | 'saveEnvironmentGraph' | 'environmentGraphYaml' | 'importEnvironmentGraph' | 'environmentGraphSuggestions'>;

type EnvironmentsDialogProps = { api: EnvironmentsApi; projectId: string; projectName: string; onClose: () => void };

function failure(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** The environments of a project, the branch of each one and the promotions between them. */
export function EnvironmentsDialog({ api, projectId, projectName, onClose }: EnvironmentsDialogProps) {
  const [graph, setGraph] = useState<EditorGraph | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [protectedBranches, setProtectedBranches] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<EnvironmentGraphSuggestion[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => () => opener?.focus(), [opener]);
  useEscape(() => { if (!saving) onClose(); });

  useEffect(() => {
    let active = true;
    Promise.all([api.activeEnvironmentGraph(projectId), api.environmentGraphSuggestions(projectId)])
      .then(([current, found]) => {
        if (!active) return;
        setGraph(current.graph ? fromSaved(current.graph) : EMPTY_GRAPH);
        setVersion(current.graph?.version ?? null);
        setProtectedBranches(current.protectedBranches);
        setSuggestions(found);
      })
      .catch((caught: unknown) => { if (active) setLoadError(failure(caught, 'The environments could not be loaded.')); });
    return () => { active = false; };
  }, [api, projectId]);

  const change = (next: EditorGraph) => { setGraph(next); setError(null); setCopied(false); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!graph) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveEnvironmentGraph(projectId, toDraft(graph));
      onClose();
    } catch (caught) {
      setError(failure(caught, 'The environments could not be saved.'));
      setSaving(false);
    }
  };

  const readYaml = async () => {
    if (importing === null) return;
    try {
      change(fromDraft(await api.importEnvironmentGraph(projectId, importing)));
      setImporting(null);
    } catch (caught) {
      setError(failure(caught, 'The YAML could not be read.'));
    }
  };

  const copyYaml = async () => {
    try {
      await navigator.clipboard.writeText(await api.environmentGraphYaml(projectId));
      setCopied(true);
    } catch (caught) {
      setError(failure(caught, 'The YAML could not be copied.'));
    }
  };

  return (
    <div className="overlay creation-overlay" onMouseDown={saving ? undefined : onClose}>
      <section className="dialog creation-dialog environments-dialog" role="dialog" aria-modal="true" aria-labelledby="environments-dialog-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span>
            <strong id="environments-dialog-title">Environments of {projectName}</strong>
            <small>{version === null ? 'Not set up yet' : `Version ${version}. Saving creates version ${version + 1}.`}</small>
          </span>
          <button type="button" aria-label="Close" disabled={saving} onClick={onClose}><X size={18} /></button>
        </header>
        {loadError && <p className="body field-error" role="alert">{loadError}</p>}
        {!loadError && !graph && <p className="body changes-note">Loading the environments…</p>}
        {graph && (
          <form className="body creation-form environments-form" onSubmit={(event) => void submit(event)} noValidate>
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
                    onClick={() => suggestion.graph && change(fromDraft(suggestion.graph))}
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
              <small className="changes-note">Keep the file in your codebase at <code>.agentango/environments.yml</code> to version it with Git.</small>
              {importing === null ? (
                <div className="environments-yaml-actions">
                  <button type="button" onClick={() => setImporting('')}><FileUp size={14} /> Import YAML</button>
                  {version !== null && <button type="button" onClick={() => void copyYaml()}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy saved YAML'}</button>}
                </div>
              ) : (
                <div className="form-field">
                  <textarea aria-label="YAML to import" rows={8} spellCheck={false} value={importing} onChange={(event) => setImporting(event.target.value)} placeholder={'version: 1\nenvironments:\n  - {name: Develop, branch: develop}\n  - {name: Production, branch: main}\ntransitions:\n  - {from: develop, to: production}'} />
                  <div className="environments-yaml-actions">
                    <button type="button" onClick={() => setImporting(null)}>Cancel import</button>
                    <button type="button" disabled={!importing.trim()} onClick={() => void readYaml()}>Read YAML</button>
                  </div>
                </div>
              )}
            </section>

            {error && <span className="field-error" role="alert">{error}</span>}
            <div className="dialog-actions">
              <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
              <button className="primary" type="submit" disabled={saving || graph.environments.length === 0}>{saving ? 'Saving...' : 'Save'}</button>
            </div>
          </form>
        )}
      </section>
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
