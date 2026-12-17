import { ArrowRight, ExternalLink, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { Promotion, PromotionComparison, PromotionResult, PromotionReview, PromotionReviewItem } from '../api/contracts';
import { latestPromotion, newer } from '../promotions/state';
import { Checks } from './Checks';

export type PromotionsApi = Pick<AgentangoApi, 'agentPromotions' | 'requestPromotion' | 'decidePromotion' | 'openPromotion'>;

type Loaded<T> = { data: T; error: null } | { data: null; error: string } | null;

const activeStatuses: ReadonlySet<Promotion['status']> = new Set(['awaiting_approval', 'approved', 'opened']);

function failure(error: unknown): string {
  return error instanceof Error ? error.message : 'Agentango could not do it.';
}

type PromotionsPanelProps = {
  api: PromotionsApi;
  projectId: string;
  agentId: string;
  /** Grows each time the tab asks GitHub again. */
  revision: number;
  promotions: Promotion[];
  onPromotionChange: (promotion: Promotion) => void;
  /** Asks GitHub again, when the user wants. */
  onRefresh?: () => void;
};

/** What each promotion of the environments would move for the codebase of the agent, and the request to move it. */
export function PromotionsPanel({ api, projectId, agentId, revision, promotions, onPromotionChange, onRefresh }: PromotionsPanelProps) {
  const [review, setReview] = useState<Loaded<PromotionReview>>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});

  const load = useCallback((isActive: () => boolean = () => true) => api.agentPromotions(projectId, agentId)
    .then((data) => { if (isActive()) setReview({ data, error: null }); })
    .catch((error: unknown) => { if (isActive()) setReview({ data: null, error: failure(error) }); }), [api, projectId, agentId]);

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    void load(() => active).finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [load, revision]);

  const act = (item: PromotionReviewItem, run: () => Promise<PromotionResult>) => {
    setBusy(item.id);
    setProblems((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== item.id)));
    void run()
      .then((result) => {
        onPromotionChange(result.promotion);
        if (result.problem) setProblems((current) => ({ ...current, [item.id]: result.problem?.message ?? '' }));
        return load();
      })
      .catch((error: unknown) => setProblems((current) => ({ ...current, [item.id]: failure(error) })))
      .finally(() => setBusy(null));
  };

  return (
    <section className="changes-section">
      <div className="changes-heading">
        <span className="section-eyebrow">From one environment to the next</span>
        {onRefresh && (
          <button type="button" className="changes-refresh" onClick={onRefresh} disabled={refreshing} aria-label="Refresh from GitHub" title="Ask GitHub again">
            <RefreshCw size={14} className={refreshing ? 'is-spinning' : ''} />
          </button>
        )}
      </div>
      <PromotionsContent
        review={review}
        promotions={promotions}
        busy={busy}
        problems={problems}
        onRequest={(item) => act(item, () => api.requestPromotion(projectId, agentId, item.id))}
        onDecide={(item, promotion, decision) => act(item, () => api.decidePromotion(projectId, promotion.id, decision))}
        onOpen={(item, promotion) => act(item, () => api.openPromotion(projectId, promotion.id))}
      />
    </section>
  );
}

type ContentProps = {
  review: Loaded<PromotionReview>;
  promotions: Promotion[];
  busy: string | null;
  problems: Record<string, string>;
  onRequest: (item: PromotionReviewItem) => void;
  onDecide: (item: PromotionReviewItem, promotion: Promotion, decision: 'approve' | 'reject') => void;
  onOpen: (item: PromotionReviewItem, promotion: Promotion) => void;
};

function PromotionsContent({ review, promotions, busy, problems, ...actions }: ContentProps) {
  if (review === null) return <p className="changes-note">Comparing the environments…</p>;
  if (review.error !== null) return <p className="changes-note is-problem">{review.error}</p>;
  const { repositoryId, transitions, problem } = review.data;
  if (problem) return <p className="changes-note is-problem">{problem.message}</p>;
  if (transitions.length === 0) return <p className="changes-note">The environments of this project have no promotions: work merges straight to its branch.</p>;
  return (
    <ul className="promotion-list">
      {transitions.map((item) => {
        const live = repositoryId ? latestPromotion(promotions, repositoryId, item.source.branch, item.target.branch) : null;
        return (
          <PromotionCard
            key={item.id}
            item={item}
            promotion={newer(item.promotion, live)}
            busy={busy === item.id}
            problem={problems[item.id]}
            {...actions}
          />
        );
      })}
    </ul>
  );
}

type CardProps = Omit<ContentProps, 'review' | 'promotions' | 'busy' | 'problems'> & {
  item: PromotionReviewItem;
  promotion: Promotion | null;
  busy: boolean;
  problem: string | undefined;
};

function PromotionCard({ item, promotion, busy, problem, onRequest, onDecide, onOpen }: CardProps) {
  const { source, target, comparison, checks, pullRequest } = item;
  const active = promotion !== null && activeStatuses.has(promotion.status);
  const canRequest = !active && (comparison?.aheadBy ?? 0) > 0;
  return (
    <li className="promotion-card" aria-label={`${source.name} to ${target.name}`}>
      <div className="promotion-route">
        <strong>{source.name}</strong>
        <ArrowRight size={14} aria-hidden="true" />
        <strong>{target.name}</strong>
        <small className={`promotion-policy${item.requiresApproval ? ' is-protected' : ''}`}>{item.requiresApproval ? 'Needs your approval' : 'No approval needed'}</small>
      </div>
      <small className="pull-request-meta"><code>{source.branch}</code> into <code>{target.branch}</code></small>
      {item.problem
        ? <p className="changes-note is-problem">{item.problem.message}</p>
        : comparison && <ComparisonSummary comparison={comparison} sourceName={source.name} targetName={target.name} />}
      {checks && <Checks state={checks.state} runs={checks.runs} />}
      {pullRequest && pullRequest.number !== promotion?.pullRequest?.number && (
        <a className="pull-request-title" href={pullRequest.url} target="_blank" rel="noreferrer">
          <span>#{pullRequest.number} {pullRequest.title}</span>
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      )}
      {promotion && <PromotionState promotion={promotion} />}
      {problem && <p className="changes-note is-problem" role="alert">{problem}</p>}
      <div className="promotion-actions">
        {promotion?.status === 'awaiting_approval' && (
          <>
            <button type="button" disabled={busy} onClick={() => onDecide(item, promotion, 'reject')}>Reject</button>
            <button type="button" className="primary" disabled={busy} onClick={() => onDecide(item, promotion, 'approve')}>Approve and open pull request</button>
          </>
        )}
        {promotion?.status === 'approved' && (
          <button type="button" className="primary" disabled={busy} onClick={() => onOpen(item, promotion)}>Open pull request</button>
        )}
        {canRequest && (
          <button type="button" className="primary" disabled={busy} onClick={() => onRequest(item)}>
            {item.requiresApproval ? 'Request promotion' : 'Promote: open pull request'}
          </button>
        )}
      </div>
    </li>
  );
}

function ComparisonSummary({ comparison, sourceName, targetName }: { comparison: PromotionComparison; sourceName: string; targetName: string }) {
  const { aheadBy, commits, files, additions, deletions, url } = comparison;
  if (aheadBy === 0) return <p className="changes-note">{targetName} has everything that {sourceName} has.</p>;
  return (
    <>
      <p className="changes-note">
        {aheadBy} {aheadBy === 1 ? 'commit' : 'commits'}, {files} {files === 1 ? 'file' : 'files'}{' '}
        <span className="diff-count is-added">+{additions}</span> <span className="diff-count is-deleted">−{deletions}</span>
        {' · '}<a href={url} target="_blank" rel="noreferrer">Compare on GitHub</a>
      </p>
      {commits.length > 0 && (
        <details className="promotion-commits">
          <summary>{commits.length < aheadBy ? `The first ${commits.length} commits` : 'Commits'}</summary>
          <ul>
            {commits.map((commit) => (
              <li key={commit.sha}>
                <a href={commit.url} target="_blank" rel="noreferrer"><code>{commit.sha.slice(0, 7)}</code></a> {commit.title}
                {commit.author && <small> · {commit.author}</small>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function PromotionState({ promotion }: { promotion: Promotion }) {
  const pull = promotion.pullRequest;
  const link = pull ? <a href={pull.url} target="_blank" rel="noreferrer">#{pull.number}</a> : null;
  const asked = promotion.requestedBy === 'agent' ? 'Asked by the agent' : 'Asked by you';
  const text = {
    awaiting_approval: <>{asked}. Waiting for your approval.</>,
    approved: <>Approved. Its pull request is not open yet.</>,
    opened: <>Pull request {link} is open. Merge it on GitHub when it is ready: Agentango never merges.</>,
    merged: <>Promoted: pull request {link} was merged.</>,
    closed: <>Pull request {link} was closed without a merge.</>,
    rejected: <>You rejected it{promotion.note ? `: ${promotion.note}` : '.'}</>,
  }[promotion.status];
  return (
    <div className={`promotion-state is-${promotion.status}`}>
      <p>{text}</p>
      {promotion.summary && activeStatuses.has(promotion.status) && <blockquote>{promotion.summary}</blockquote>}
    </div>
  );
}
