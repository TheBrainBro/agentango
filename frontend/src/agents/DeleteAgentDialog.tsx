import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';

import type { AgentangoApi } from '../api/client';
import type { WorktreeRemoval } from '../api/contracts';
import { useEscape } from '../menu/useEscape';
import type { AgentNode } from '../types/canvas';

const SHOWN_FILES = 8;

type DeleteAgentDialogProps = {
  agent: AgentNode;
  api: Pick<AgentangoApi, 'worktreeRemoval'>;
  /** Has to be stable. */
  onCancel: () => void;
  /** Rejects when the agent could not be deleted. */
  onDelete: (deleteWorktree: boolean) => Promise<void>;
};

/** Asks before deleting an agent and, when it has its own folder, whether to delete it too. */
export function DeleteAgentDialog({ agent, api, onCancel, onDelete }: DeleteAgentDialogProps) {
  const [removal, setRemoval] = useState<WorktreeRemoval | null>(null);
  const [deleteWorktree, setDeleteWorktree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { name, project, workspace } = agent.data;
  const path = workspace?.mode === 'worktree' ? workspace.path : null;

  useEscape(onCancel);

  useEffect(() => {
    if (!path) return;
    let active = true;
    api.worktreeRemoval(project, agent.id)
      .then((value) => { if (active) setRemoval(value); })
      .catch(() => { if (active) setRemoval({ available: false, reason: 'Its folder could not be checked.', ignoredFiles: [], keptBranches: [] }); });
    return () => { active = false; };
  }, [agent.id, api, path, project]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (deleting) return;
    setDeleting(true);
    setError(null);
    onDelete(deleteWorktree).catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'The agent could not be deleted.');
      setDeleting(false);
    });
  };

  return (
    <div className="overlay" onMouseDown={onCancel}>
      <section className="dialog creation-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-agent-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <span><strong id="delete-agent-title">Delete {name}?</strong><small>Its history is deleted too. This cannot be undone.</small></span>
          <button type="button" aria-label="Close" onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body creation-form" onSubmit={submit}>
          {path && (
            <div className="workspace-field">
              <label className="workspace-toggle">
                <input type="checkbox" checked={deleteWorktree} disabled={!removal?.available || deleting} aria-describedby="delete-folder-help" onChange={(event) => setDeleteWorktree(event.target.checked)} />
                <span>
                  <strong>Also delete its folder</strong>
                  <small className="delete-path">{path}</small>
                  <small id="delete-folder-help">{folderHelp(removal, deleteWorktree)}</small>
                </span>
              </label>
              {removal?.available && removal.ignoredFiles.length > 0 && (
                <p className="workspace-warning">Files that Git ignores and are only in this folder: {listed(removal.ignoredFiles)}. They go with it.</p>
              )}
            </div>
          )}
          {error && <p className="creation-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" autoFocus onClick={onCancel}>Cancel</button>
            <button className="danger" type="submit" disabled={deleting}><Trash2 size={15} aria-hidden="true" /> {deleting ? 'Deleting…' : 'Delete agent'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function folderHelp(removal: WorktreeRemoval | null, deleteWorktree: boolean): string {
  if (!removal) return 'Checking if it has work that would be lost…';
  if (!removal.available) return `Nothing is deleted from your computer. ${removal.reason}`;
  if (!deleteWorktree) return 'The folder and its branch stay on your computer unless you choose this.';
  if (removal.keptBranches.length === 0) return 'Everything is committed, and its branch has no commits of its own, so it is deleted too.';
  return `Everything is committed. ${removal.keptBranches.join(' and ')} ${removal.keptBranches.length === 1 ? 'stays' : 'stay'} in your repository.`;
}

function listed(files: string[]): string {
  const shown = files.slice(0, SHOWN_FILES).join(', ');
  return files.length > SHOWN_FILES ? `${shown} and ${files.length - SHOWN_FILES} more` : shown;
}
