import { ArrowRight, Check, ChevronRight, Copy, ExternalLink, FileCode2, FileUp, FolderOpen, GitBranch, LayoutTemplate, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { EnvironmentGraphSuggestion } from '../api/contracts';
import { addEnvironment, addTransition, isProtected, line, removeEnvironment, type EditorGraph, type EditorTransition } from './draft';
import type { EnvironmentEditor } from './useEnvironmentEditor';

/** Where the format of the environments file is described in full. */
export const ENVIRONMENTS_DOCS_URL = 'https://github.com/TheBrainBro/agentango/blob/develop/docs/environments.md';

const EXAMPLE = `version: 1
environments:
  - {key: develop, name: Develop, branch: develop}
  - {key: production, name: Production, branch: main}
transitions:
  - {from: develop, to: production, requiresApproval: true}`;

const SOURCE_ICON = { template: LayoutTemplate, repository: FileCode2, dotclaude: GitBranch } as const;

type EnvironmentsPanelProps = {
  editor: EnvironmentEditor;
  /** Why the environments file of the codebase cannot be looked for now: the project has no folder, or a new one that
   * is not saved yet. */
  folder?: 'missing' | 'changed';
  onOpenGeneral: () => void;
};

/** The environments of a project, the branch of each one and the promotions between them. */
export function EnvironmentsPanel({ editor, folder, onOpenGeneral }: EnvironmentsPanelProps) {
  const { graph, version, protectedBranches, suggestions, notice, loadError, error, change, applySuggestion, importFile, copyYaml, markSeen } = editor;
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { markSeen(); }, [markSeen]);

  if (loadError) return <p className="field-error" role="alert">{loadError}</p>;
  if (!graph) return <p className="environments-hint">Loading the environments…</p>;

  const empty = graph.environments.length === 0;

  return (
    <div className="environments-panel">
      <FlowSummary graph={graph} version={version} />

      {folder && (
        <div className="environments-notice is-neutral">
          <FolderOpen size={15} aria-hidden="true" />
          <span>{folder === 'missing' ? 'Add the folder of the project, and Agentango will look there for its environments file.' : 'Save the new folder, and open Edit again to look for the environments file there.'}</span>
          {folder === 'missing' && <button type="button" onClick={onOpenGeneral}>Go to General</button>}
        </div>
      )}
      {notice?.kind === 'loaded' && (
        <div className="environments-notice" role="status">
          <FileCode2 size={15} aria-hidden="true" />
          <span>Loaded from {notice.suggestion.description}. Save to use it.</span>
        </div>
      )}
      {notice?.kind === 'differs' && (
        <div className="environments-notice" role="status">
          <FileCode2 size={15} aria-hidden="true" />
          <span>{notice.suggestion.description} differs from the saved version.</span>
          <button type="button" onClick={() => applySuggestion(notice.suggestion)}>Load it</button>
        </div>
      )}

      <StartFrom key={empty ? 'empty' : 'filled'} suggestions={suggestions} open={empty} onApply={applySuggestion} />

      <section className="environments-section" aria-labelledby="environments-list">
        <h3 id="environments-list" className="section-eyebrow">Environments</h3>
        {empty ? (
          <div className="environments-empty">
            <GitBranch size={16} aria-hidden="true" />
            <span><strong>No environments yet</strong> Each one is a branch that holds a stage of your work, like develop or main.</span>
            <button type="button" onClick={() => change(addEnvironment(graph))}><Plus size={14} /> Add environment</button>
          </div>
        ) : (
          <>
            <div className="environment-columns" aria-hidden="true"><span>Name</span><span>Branch</span></div>
            <ul className="environment-rows">
              {graph.environments.map((environment, index) => (
                <li key={environment.id} className="environment-row">
                  <input
                    aria-label={`Name of environment ${index + 1}`}
                    value={environment.name}
                    placeholder="Staging"
                    onChange={(event) => change({ ...graph, environments: graph.environments.map((item) => item.id === environment.id ? { ...item, name: event.target.value } : item) })}
                  />
                  <span className="branch-input">
                    <GitBranch size={13} aria-hidden="true" />
                    <input
                      aria-label={`Branch of environment ${index + 1}`}
                      value={environment.branch}
                      placeholder="staging"
                      spellCheck={false}
                      onChange={(event) => change({ ...graph, environments: graph.environments.map((item) => item.id === environment.id ? { ...item, branch: event.target.value } : item) })}
                    />
                  </span>
                  <button type="button" className="icon-button" aria-label={`Remove ${environment.name || `environment ${index + 1}`}`} title="Remove it and its promotions" onClick={() => change(removeEnvironment(graph, environment.id))}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="environments-add" onClick={() => change(addEnvironment(graph))}><Plus size={14} /> Add environment</button>
          </>
        )}
      </section>

      <section className="environments-section" aria-labelledby="environments-promotions">
        <h3 id="environments-promotions" className="section-eyebrow">Promotions</h3>
        {graph.transitions.length === 0 ? (
          <div className="environments-empty">
            <ArrowRight size={16} aria-hidden="true" />
            <span>{emptyPromotions(graph)}</span>
            {graph.environments.length > 1 && <button type="button" onClick={() => change(addTransition(graph))}><Plus size={14} /> Add promotion</button>}
          </div>
        ) : (
          <>
            <div className="environment-columns is-promotion" aria-hidden="true"><span>From</span><span /><span>To</span></div>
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
            <button type="button" className="environments-add" onClick={() => change(addTransition(graph))}><Plus size={14} /> Add promotion</button>
          </>
        )}
      </section>

      <section className="environments-section" aria-labelledby="environments-file">
        <h3 id="environments-file" className="section-eyebrow">Environments file</h3>
        <p className="environments-hint">
          Commit <code>.agentango/environments.yml</code> to the folder of the project, and Agentango loads it here. It versions your
          environments with Git, next to your code. You can also import any YAML file.
        </p>
        <details className="environments-format">
          <summary><ChevronRight size={14} aria-hidden="true" /> File format</summary>
          <pre>{EXAMPLE}</pre>
          <ul>
            <li><code>key</code> is optional and comes from the name. Transitions name environments by their key.</li>
            <li>Each environment has its own branch, and promotions cannot go back to where they came from.</li>
            <li><code>requiresApproval</code> is true by default, and always true for promotions to {protectedBranches.join(', ')}.</li>
          </ul>
          <a href={ENVIRONMENTS_DOCS_URL} target="_blank" rel="noreferrer">Full reference <ExternalLink size={12} aria-hidden="true" /></a>
        </details>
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

/** The flow at a glance, and whether it is saved. */
function FlowSummary({ graph, version }: { graph: EditorGraph; version: number | null }) {
  const ordered = line(graph);
  const environments = ordered ?? graph.environments;
  return (
    <div className="flow-summary">
      {environments.length === 0 ? (
        <span className="flow-summary-empty">No flow yet. Start from a template or your environments file.</span>
      ) : (
        <ol className="promotion-flow" aria-label="Flow">
          {environments.map((environment, index) => (
            <li key={environment.id}>
              {index > 0 && (ordered ? <ArrowRight size={13} aria-hidden="true" /> : <span aria-hidden="true">·</span>)}
              <span className="flow-step"><strong>{environment.name || '…'}</strong><code>{environment.branch || '…'}</code></span>
            </li>
          ))}
        </ol>
      )}
      <span className={`environments-badge ${version === null ? '' : 'is-saved'}`} title={version === null ? undefined : `Saving a change creates version ${version + 1}.`}>
        {version === null ? 'Not saved' : `Version ${version}`}
      </span>
    </div>
  );
}

/** The templates and the files of the codebase. Folded once there are environments, since applying one replaces them. */
function StartFrom({ suggestions, open, onApply }: { suggestions: EnvironmentGraphSuggestion[]; open: boolean; onApply: (suggestion: EnvironmentGraphSuggestion) => void }) {
  return (
    <details className="start-from" open={open}>
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <span className="section-eyebrow">{open ? 'Start from' : 'Replace with a template or a file'}</span>
      </summary>
      <div className="environment-suggestions">
        {suggestions.map((suggestion) => {
          const Icon = SOURCE_ICON[suggestion.source];
          return (
            <button
              key={suggestion.id}
              type="button"
              className="environment-suggestion"
              disabled={!suggestion.graph}
              title={suggestion.problem ?? suggestion.description}
              onClick={() => onApply(suggestion)}
            >
              <strong><Icon size={14} aria-hidden="true" /> {suggestion.label}</strong>
              <small>{suggestion.problem ?? suggestion.description}</small>
            </button>
          );
        })}
      </div>
    </details>
  );
}

function emptyPromotions(graph: EditorGraph) {
  if (graph.environments.length === 0) return 'Promotions move work from one environment to the next. Add environments first.';
  if (graph.environments.length === 1) {
    const branch = graph.environments[0].branch.trim();
    return `With one environment, work merges straight to ${branch ? branch : 'its branch'}: trunk-based development.`;
  }
  return 'No promotions yet. Add one for each step that moves work forward, like develop to main.';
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
    <li className="environment-row is-promotion">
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
