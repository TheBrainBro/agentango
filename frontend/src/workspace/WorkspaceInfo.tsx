import { Check, Copy, Folder, FolderPlus, GitBranch, Info, PencilLine, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { AgentWorkspace } from '../types/canvas';
import { countChanges, shortPath } from './text';

const FEEDBACK_MS = 2000;

type WorkspaceInfoProps = {
  workspace?: AgentWorkspace;
  /** Creates the folder again. Rejects with the message to show. */
  onRestore: () => Promise<void>;
};

/** In which branch and folder the agent works, and what is not committed there. */
export function WorkspaceInfo({ workspace, onRestore }: WorkspaceInfoProps) {
  const timer = useRef<number>(undefined);
  const [copied, setCopied] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!workspace) return null;
  const { mode, path, branch, uncommittedChanges, problem, canRestore, kept } = workspace;
  if (!path) return mode === 'worktree'
    ? <div className="workspace-info"><span><GitBranch size={14} aria-hidden="true" /> Its branch and folder are created with its first task</span></div>
    : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      return;
    }
    window.clearTimeout(timer.current);
    setCopied(true);
    timer.current = window.setTimeout(() => setCopied(false), FEEDBACK_MS);
  };
  const CopyIcon = copied ? Check : Copy;

  const restore = () => {
    setRestoring(true);
    setRestoreError(null);
    onRestore()
      .catch((error: unknown) => setRestoreError(error instanceof Error ? error.message : String(error)))
      .finally(() => setRestoring(false));
  };

  return (
    <div className="workspace-info">
      {branch && <span title={branch}><GitBranch size={14} aria-hidden="true" /> <span className="sr-only">Branch: </span><b>{branch}</b></span>}
      <span title={path}>
        <Folder size={14} aria-hidden="true" /> <b>{mode === 'worktree' ? shortPath(path) : `Project folder: ${shortPath(path)}`}</b>
        <button type="button" aria-label="Copy folder path" title="Copy folder path" onClick={() => void copy()}><CopyIcon size={13} aria-hidden="true" /></button>
        <span role="status" className="sr-only">{copied ? 'Copied' : ''}</span>
      </span>
      {uncommittedChanges !== null && uncommittedChanges > 0 && <span><PencilLine size={14} aria-hidden="true" /> {countChanges(uncommittedChanges)}</span>}
      {kept && <span><Info size={14} aria-hidden="true" /> {kept}</span>}
      {restoreError && !(problem && canRestore) && <span><TriangleAlert size={14} aria-hidden="true" /> {restoreError}</span>}
      {problem && (
        <div className="workspace-problem" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          {canRestore ? (
            <div>
              <strong>Folder not found</strong>
              <p>{branch ? <>Your commits are safe in <b>{branch}</b>.</> : 'Your commits are safe in its repository.'}</p>
              {restoreError && <p>{restoreError}</p>}
              <button type="button" className="workspace-restore" disabled={restoring} onClick={restore}>
                <FolderPlus size={14} aria-hidden="true" /> {restoring ? 'Restoring…' : 'Restore folder'}
              </button>
            </div>
          ) : (
            <div>
              <strong>Its folder cannot be used</strong>
              <p>{problem}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
