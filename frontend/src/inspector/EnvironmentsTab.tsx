import { ChevronDown, ChevronRight, CircleCheck, CircleMinus, CircleX, Clock, ExternalLink, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { AgentChanges, AgentGitHub, ChangedFile, CheckRun, FileDiff, PullRequest } from '../api/contracts';

export type ChangesApi = Pick<AgentangoApi, 'agentGitHub' | 'agentChanges' | 'agentFileDiff'>;

/** GitHub is asked again this often while the tab is open. */
export const REFRESH_MILLISECONDS = 60_000;

type Loaded<T> = { data: T; error: null } | { data: null; error: string } | null;

function failure(error: unknown): string {
  return error instanceof Error ? error.message : 'Agentango could not load it.';
}

/** The pull request, checks and changes of the branch of an agent. Environments come later. */
export function EnvironmentsTab({ api, projectId, agentId }: { api: ChangesApi; projectId: string; agentId: string }) {
  const [github, setGitHub] = useState<Loaded<AgentGitHub>>(null);
  const [changes, setChanges] = useState<Loaded<AgentChanges>>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback((isActive: () => boolean = () => true) => {
    setRefreshing(true);
    const asked = [
      api.agentGitHub(projectId, agentId)
        .then((data) => { if (isActive()) setGitHub({ data, error: null }); })
        .catch((error: unknown) => { if (isActive()) setGitHub({ data: null, error: failure(error) }); }),
      api.agentChanges(projectId, agentId)
        .then((data) => { if (isActive()) setChanges({ data, error: null }); })
        .catch((error: unknown) => { if (isActive()) setChanges({ data: null, error: failure(error) }); }),
    ];
    void Promise.all(asked).then(() => { if (isActive()) setRefreshing(false); });
  }, [api, projectId, agentId]);

  useEffect(() => {
    let active = true;
    setGitHub(null);
    setChanges(null);
    refresh(() => active);
    const timer = window.setInterval(() => refresh(() => active), REFRESH_MILLISECONDS);
    return () => { active = false; window.clearInterval(timer); };
  }, [refresh]);

  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Environments">
      <section className="changes-section">
        <div className="changes-heading">
          <span className="section-eyebrow">Pull request</span>
          <button type="button" className="changes-refresh" onClick={() => refresh()} disabled={refreshing} aria-label="Refresh from GitHub" title="Ask GitHub again">
            <RefreshCw size={14} className={refreshing ? 'is-spinning' : ''} />
          </button>
        </div>
        <PullRequestPanel github={github} />
      </section>
      <section className="changes-section">
        <span className="section-eyebrow">Changes</span>
        <ChangesPanel changes={changes} load={(path) => api.agentFileDiff(projectId, agentId, path)} />
      </section>
    </div>
  );
}

function PullRequestPanel({ github }: { github: Loaded<AgentGitHub> }) {
  if (github === null) return <p className="changes-note">Asking GitHub…</p>;
  if (github.error !== null) return <p className="changes-note is-problem">{github.error}</p>;
  const { repository, branch, pullRequest, checks, problem } = github.data;
  if (problem) return <p className="changes-note is-problem">{problem.message}</p>;
  if (!branch) return <p className="changes-note">The agent is not on a branch, so it has no pull request.</p>;
  if (!pullRequest) {
    return (
      <p className="changes-note">
        No pull request for <code>{branch}</code>
        {repository && <> in <a href={repository.url} target="_blank" rel="noreferrer">{repository.fullName}</a></>}.
      </p>
    );
  }
  return (
    <div className="pull-request-card">
      <a className="pull-request-title" href={pullRequest.url} target="_blank" rel="noreferrer">
        <PullRequestIcon pullRequest={pullRequest} />
        <span>#{pullRequest.number} {pullRequest.title}</span>
        <ExternalLink size={13} aria-hidden="true" />
      </a>
      <small className="pull-request-meta">
        <span className={`pull-request-state is-${pullRequest.state}`}>{pullRequest.draft && pullRequest.state === 'open' ? 'Draft' : stateName[pullRequest.state]}</span>
        {' '}<code>{pullRequest.headBranch}</code> into <code>{pullRequest.baseBranch}</code>
      </small>
      {checks && <Checks state={checks.state} runs={checks.runs} />}
    </div>
  );
}

const stateName = { open: 'Open', merged: 'Merged', closed: 'Closed' } as const;

function PullRequestIcon({ pullRequest }: { pullRequest: PullRequest }) {
  if (pullRequest.state === 'merged') return <GitMerge size={16} aria-hidden="true" />;
  if (pullRequest.state === 'closed') return <GitPullRequestClosed size={16} aria-hidden="true" />;
  return pullRequest.draft ? <GitPullRequestDraft size={16} aria-hidden="true" /> : <GitPullRequest size={16} aria-hidden="true" />;
}

const checksSummary = { passing: 'All checks pass', failing: 'Some checks fail', pending: 'Checks are running', none: 'No checks' } as const;

function Checks({ state, runs }: { state: keyof typeof checksSummary; runs: CheckRun[] }) {
  return (
    <div className="checks">
      <strong className={`checks-summary is-${state}`}>{checksSummary[state]}</strong>
      {runs.length > 0 && (
        <ul className="checks-list">
          {runs.map((run, index) => (
            <li key={`${run.name}-${index}`} className={`is-${run.state}`}>
              <CheckIcon state={run.state} />
              {run.url ? <a href={run.url} target="_blank" rel="noreferrer">{run.name}</a> : <span>{run.name}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CheckIcon({ state }: { state: CheckRun['state'] }) {
  const label = { passing: 'Passed', failing: 'Failed', pending: 'Running', skipped: 'Skipped' }[state];
  const Icon = { passing: CircleCheck, failing: CircleX, pending: Clock, skipped: CircleMinus }[state];
  return <Icon size={14} aria-label={label} />;
}

function ChangesPanel({ changes, load }: { changes: Loaded<AgentChanges>; load: (path: string) => Promise<FileDiff> }) {
  if (changes === null) return <p className="changes-note">Reading the changes…</p>;
  if (changes.error !== null) return <p className="changes-note is-problem">{changes.error}</p>;
  const { base, files, truncated, problem } = changes.data;
  if (problem) return <p className="changes-note is-problem">{problem}</p>;
  if (files.length === 0) return <p className="changes-note">No changes from <code>{base?.name}</code>.</p>;
  const additions = files.reduce((total, file) => total + file.additions, 0);
  const deletions = files.reduce((total, file) => total + file.deletions, 0);
  return (
    <>
      <p className="changes-note">
        {files.length} {files.length === 1 ? 'file' : 'files'} changed from <code>{base?.name}</code>, committed or not.{' '}
        <span className="diff-count is-added">+{additions}</span> <span className="diff-count is-deleted">−{deletions}</span>
      </p>
      <ul className="changed-files">
        {files.map((file) => <ChangedFileRow key={file.path} file={file} load={load} />)}
      </ul>
      {truncated && <p className="changes-note">Only the first {files.length} files are shown.</p>}
    </>
  );
}

const statusLetter = { added: 'A', deleted: 'D', modified: 'M' } as const;

function ChangedFileRow({ file, load }: { file: ChangedFile; load: (path: string) => Promise<FileDiff> }) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<Loaded<FileDiff>>(null);
  const toggle = () => {
    const opening = !open;
    setOpen(opening);
    if (opening && diff === null) {
      void load(file.path)
        .then((data) => setDiff({ data, error: null }))
        .catch((error: unknown) => setDiff({ data: null, error: failure(error) }));
    }
  };
  return (
    <li>
      <button type="button" className="changed-file" aria-expanded={open} onClick={toggle}>
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        <span className={`file-status is-${file.status}`} title={file.status}>{statusLetter[file.status]}</span>
        <span className="changed-file-path">{file.path}</span>
        {file.binary
          ? <small>Binary</small>
          : <small><span className="diff-count is-added">+{file.additions}</span> <span className="diff-count is-deleted">−{file.deletions}</span></small>}
      </button>
      {open && <DiffView diff={diff} />}
    </li>
  );
}

function DiffView({ diff }: { diff: Loaded<FileDiff> }) {
  if (diff === null) return <p className="changes-note">Loading the diff…</p>;
  if (diff.error !== null) return <p className="changes-note is-problem">{diff.error}</p>;
  if (diff.data.binary) return <p className="changes-note">This file is binary.</p>;
  const lines = diff.data.patch.split('\n');
  // The header before the first hunk repeats what the row already says.
  const start = lines.findIndex((line) => line.startsWith('@@'));
  return (
    <>
      <pre className="diff-view" aria-label={`Diff of ${diff.data.path}`}>
        {lines.slice(Math.max(start, 0)).map((line, index) => (
          <span key={index} className={lineClass(line)}>{line || ' '}{'\n'}</span>
        ))}
      </pre>
      {diff.data.truncated && <p className="changes-note">The diff is too long, and only its beginning is shown.</p>}
    </>
  );
}

function lineClass(line: string): string {
  if (line.startsWith('@@')) return 'diff-hunk';
  if (line.startsWith('+')) return 'diff-added';
  if (line.startsWith('-')) return 'diff-deleted';
  return '';
}
