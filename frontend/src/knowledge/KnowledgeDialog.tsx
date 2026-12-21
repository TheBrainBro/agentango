import { AlertCircle, BookOpen, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { Fragment, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import type { KnowledgeAuthor, KnowledgeDraft, KnowledgeEntry, KnowledgeKind } from '../api/contracts';
import { useEscape } from '../menu/useEscape';
import { relativeTime } from '../usage/format';
import { useKnowledge, type KnowledgeApi } from './useKnowledge';

export const MAX_TITLE_LENGTH = 120;
export const MAX_CONTENT_LENGTH = 2000;

export const kindLabels: Record<KnowledgeKind, string> = {
  decision: 'Decision',
  finding: 'Finding',
  convention: 'Convention',
  pitfall: 'Pitfall',
};

const kinds = Object.keys(kindLabels) as KnowledgeKind[];
const emptyDraft: KnowledgeDraft = { kind: 'decision', title: '', content: '' };

type Editing = { entryId: string | null; draft: KnowledgeDraft };

type KnowledgeDialogProps = {
  api: KnowledgeApi;
  projectId: string;
  projectName: string;
  /** Changes with every knowledge event of the project, so what the agents write shows at once. */
  revision: number;
  onClose: () => void;
};

export function authorName(author: KnowledgeAuthor): string {
  return author.kind === 'user' ? 'you' : author.name || 'a deleted agent';
}

/** The text of an entry, with what is between backticks shown as code, as the agents write it. */
export function withInlineCode(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`)/).map((part, index) => (
    index % 2 === 1 ? <code key={index}>{part.slice(1, -1)}</code> : <Fragment key={index}>{part}</Fragment>
  ));
}

type EntryProps = {
  entry: KnowledgeEntry;
  deleting: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
};

/** One entry. A long one shows its first lines until the user asks for the rest. */
function KnowledgeItem({ entry, deleting, busy, onEdit, onDelete, onCancelDelete, onConfirmDelete }: EntryProps) {
  const contentRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || expanded) return;
    const measure = () => setOverflows(content.scrollHeight > content.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [entry.content, expanded]);

  const edited = entry.createdAt !== entry.updatedAt;
  return (
    <li>
      <div className="knowledge-entry-heading">
        <strong>{entry.title}</strong>
        <span className="knowledge-actions">
          <button type="button" aria-label={`Edit ${entry.title}`} title="Edit" onClick={onEdit}><Pencil size={14} /></button>
          <button type="button" aria-label={`Delete ${entry.title}`} title="Delete" onClick={onDelete}><Trash2 size={14} /></button>
        </span>
      </div>
      <div className="knowledge-meta">
        <span className={`knowledge-kind is-${entry.kind}`}>{kindLabels[entry.kind]}</span>
        <small title={new Date(entry.updatedAt).toLocaleString()}>
          {edited
            ? `By ${authorName(entry.createdBy)}, edited by ${authorName(entry.updatedBy)} ${relativeTime(new Date(entry.updatedAt))}`
            : `By ${authorName(entry.createdBy)}, ${relativeTime(new Date(entry.createdAt))}`}
        </small>
      </div>
      <p ref={contentRef} className={expanded ? undefined : 'is-clamped'}>{withInlineCode(entry.content)}</p>
      {(overflows || expanded) && (
        <button type="button" className="knowledge-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
      {deleting && (
        <div className="knowledge-confirm" role="group" aria-label="Confirm deletion">
          <span>Delete this entry for every agent?</span>
          <button type="button" onClick={onCancelDelete} disabled={busy}>Cancel</button>
          <button type="button" className="danger" onClick={onConfirmDelete} disabled={busy}>Delete</button>
        </div>
      )}
    </li>
  );
}

/** What the agents of a project share. The user reads, edits and deletes all of it. */
export function KnowledgeDialog({ api, projectId, projectName, revision, onClose }: KnowledgeDialogProps) {
  const knowledge = useKnowledge(api, projectId, revision);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscape(() => {
    if (busy) return;
    if (editing) setEditing(null);
    else if (deleting) setDeleting(null);
    else onClose();
  });

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing || busy) return;
    if (await run(() => knowledge.save(editing.draft, editing.entryId ?? undefined), 'Agentango could not save the entry.')) setEditing(null);
  };

  const remove = async (entryId: string) => {
    if (await run(() => knowledge.remove(entryId), 'Agentango could not delete the entry.')) setDeleting(null);
  };

  const open = (entry: KnowledgeEntry | null) => {
    setError(null);
    setDeleting(null);
    setEditing(entry ? { entryId: entry.id, draft: { kind: entry.kind, title: entry.title, content: entry.content } } : { entryId: null, draft: emptyDraft });
  };

  const draft = editing?.draft;
  const change = (next: Partial<KnowledgeDraft>) => setEditing((current) => current && { ...current, draft: { ...current.draft, ...next } });

  return (
    <div className="overlay">
      <section className="dialog knowledge-dialog" role="dialog" aria-modal="true" aria-labelledby="knowledge-title">
        <header>
          <span>
            <strong id="knowledge-title">{editing ? (editing.entryId ? 'Edit entry' : 'New entry') : 'Knowledge'}</strong>
            <small>{editing ? `Every agent of ${projectName} can find it.` : `What the agents of ${projectName} share. They read it only when they search.`}</small>
          </span>
          <button type="button" aria-label="Close knowledge" onClick={onClose}><X size={18} /></button>
        </header>
        {editing && draft ? (
          <form className="body knowledge-form" onSubmit={(event) => void submit(event)}>
            <fieldset className="relationship-kinds knowledge-kinds">
              <legend className="sr-only">Kind</legend>
              {kinds.map((kind) => (
                <label key={kind}>
                  <input className="sr-only" type="radio" name="knowledge-kind" value={kind} checked={draft.kind === kind} onChange={() => change({ kind })} />
                  {kindLabels[kind]}
                </label>
              ))}
            </fieldset>
            <div className="form-field"><label htmlFor="knowledge-entry-title">Title</label><input id="knowledge-entry-title" autoFocus maxLength={MAX_TITLE_LENGTH} value={draft.title} onChange={(event) => change({ title: event.target.value })} /></div>
            <div className="form-field">
              <label htmlFor="knowledge-entry-content">Content</label>
              <textarea id="knowledge-entry-content" rows={6} maxLength={MAX_CONTENT_LENGTH} value={draft.content} onChange={(event) => change({ content: event.target.value })} placeholder="One fact, and where it applies." />
              <small className="knowledge-count">{draft.content.length} / {MAX_CONTENT_LENGTH}</small>
            </div>
            {error && <p className="relationship-error" role="alert"><AlertCircle size={15} />{error}</p>}
            <div className="dialog-actions">
              <button type="button" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
              <button className="primary" type="submit" disabled={busy || !draft.title.trim() || !draft.content.trim()}>{editing.entryId ? 'Save' : 'Add entry'}</button>
            </div>
          </form>
        ) : (
          <>
            <div className="knowledge-toolbar">
              <label className="knowledge-search">
                <Search size={15} aria-hidden="true" />
                <input type="search" aria-label="Search knowledge" placeholder="Search" value={knowledge.query} onChange={(event) => knowledge.setQuery(event.target.value)} />
              </label>
              <select aria-label="Kind" value={knowledge.kind ?? ''} onChange={(event) => knowledge.setKind((event.target.value || null) as KnowledgeKind | null)}>
                <option value="">All kinds</option>
                {kinds.map((kind) => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}
              </select>
              <button type="button" className="primary" onClick={() => open(null)}><Plus size={15} aria-hidden="true" /> New entry</button>
            </div>
            <div className="body knowledge-body">
              {knowledge.loadError && <p className="relationship-error" role="alert"><AlertCircle size={15} />{knowledge.loadError}</p>}
              {error && <p className="relationship-error" role="alert"><AlertCircle size={15} />{error}</p>}
              {knowledge.entries?.length === 0 && (
                knowledge.filtered
                  ? <p className="empty-state">No entries match.</p>
                  : (
                    <div className="environment-empty">
                      <span className="environment-empty-icon"><BookOpen size={20} aria-hidden="true" /></span>
                      <h2>No knowledge yet</h2>
                      <p>The agents add entries as they learn about the project. You can add your own decisions too.</p>
                    </div>
                  )
              )}
              {knowledge.entries && knowledge.entries.length > 0 && (
                <ul className="knowledge-list" aria-label="Entries">
                  {knowledge.entries.map((entry) => (
                    <KnowledgeItem
                      key={entry.id}
                      entry={entry}
                      deleting={deleting === entry.id}
                      busy={busy}
                      onEdit={() => open(entry)}
                      onDelete={() => { setError(null); setDeleting(entry.id); }}
                      onCancelDelete={() => setDeleting(null)}
                      onConfirmDelete={() => void remove(entry.id)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
