import { Check, Copy, Folder, FolderPlus, GitBranch, Info, PencilLine, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { AgentWorkspace } from '../types/canvas';
import { countChanges, shortPath } from './text';

const FEEDBACK_MS = 2000;

/** In which branch and folder the agent works, and what is not committed there. */
export function WorkspaceInfo({ workspace, onRestore }: { workspace?: AgentWorkspace; onRestore: () => void }) {
  const timer = useRef<number>(undefined);
  const [copied, setCopied] = useState(false);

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
      {problem && (
        <div className="workspace-problem" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <div>
            <strong>{canRestore ? 'Its folder is missing' : 'Its folder cannot be used'}</strong>
            <p>{problem}</p>
            {canRestore && <button type="button" className="workspace-restore" onClick={onRestore}><FolderPlus size={14} aria-hidden="true" /> Create the folder again</button>}
          </div>
        </div>
      )}
    </div>
  );
}
