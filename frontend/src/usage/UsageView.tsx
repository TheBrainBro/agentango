import { BarChart3, FolderOpen, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ProjectUsage, RateLimitReading, TokenCounts, UsageTotals } from '../api/contracts';
import {
  formatCost,
  formatTokens,
  formatUtilization,
  limitLabel,
  limitStatus,
  outcomeLabels,
  periodStart,
  relativeTime,
  resetText,
  totalTokens,
  usagePeriods,
  type UsagePeriod,
} from './format';

export type UsageApi = Pick<AgentangoApi, 'usage'>;

type UsageViewProps = {
  api: UsageApi;
  /** Null when every project is shown: usage is never added up across projects. */
  project: { id: string; name: string } | null;
  projects: Array<{ id: string; name: string }>;
  /** Changes when a project reports usage or a limit, to read it again. */
  revision: number;
  onChooseProject: (projectId: string) => void;
};

const COST_NOTE = 'Estimated at API prices from what Claude Code reports. It is not what your subscription bills.';

/** What the agents of a project used, and the quota limits that the providers reported. */
export function UsageView({ api, project, projects, revision, onChooseProject }: UsageViewProps) {
  const [period, setPeriod] = useState<UsagePeriod>('7d');
  const [usage, setUsage] = useState<ProjectUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const projectId = project?.id ?? null;

  useEffect(() => {
    if (!projectId) return;
    let closed = false;
    setError(null);
    api.usage(projectId, periodStart(period))
      .then((loaded) => { if (!closed) setUsage(loaded); })
      .catch(() => { if (!closed) setError('The usage could not be loaded.'); });
    return () => { closed = true; };
  }, [api, attempt, period, projectId, revision]);

  // A new project or period starts empty, so what shows is never from another one.
  useEffect(() => { setUsage(null); }, [projectId, period]);

  if (!project) {
    return (
      <div className="mode-empty">
        <BarChart3 size={30} />
        <h1>Choose a project</h1>
        <p>Usage is shown for one project at a time, so the numbers of different projects never mix.</p>
        {projects.length > 0 && (
          <div className="usage-projects">
            {projects.map((item) => <button key={item.id} onClick={() => onChooseProject(item.id)}><FolderOpen size={15} aria-hidden="true" /> {item.name}</button>)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="usage-view">
      <header>
        <span><BarChart3 size={20} /></span>
        <div><h1>Usage</h1><p>Tokens that each provider measured, estimated cost and quota limits in {project.name}.</p></div>
        <div className="usage-periods" role="group" aria-label="Period">
          {usagePeriods.map((item) => (
            <button key={item.id} className={period === item.id ? 'active' : ''} aria-pressed={period === item.id} onClick={() => setPeriod(item.id)}>{item.label}</button>
          ))}
        </div>
      </header>
      {error && (
        <p className="usage-error" role="alert">{error} <button onClick={() => setAttempt((value) => value + 1)}><RotateCcw size={14} aria-hidden="true" /> Try again</button></p>
      )}
      {!usage && !error && <p className="usage-loading">Loading usage…</p>}
      {usage && <UsageContent usage={usage} />}
    </div>
  );
}

function UsageContent({ usage }: { usage: ProjectUsage }) {
  const now = new Date();
  return (
    <>
      <section aria-labelledby="usage-limits">
        <h2 id="usage-limits">Quota limits</h2>
        {usage.rateLimits.length === 0
          ? <p className="usage-empty">No provider has reported a limit in this project yet.</p>
          : <div className="usage-limits">{usage.rateLimits.map((reading) => <LimitCard key={`${reading.provider}-${reading.rateLimitType}`} reading={reading} now={now} />)}</div>}
      </section>

      {usage.totals.turns === 0 ? (
        <section aria-labelledby="usage-tokens">
          <h2 id="usage-tokens">Tokens</h2>
          <p className="usage-empty">No turns in this period.</p>
        </section>
      ) : (
        <>
          <section aria-labelledby="usage-tokens">
            <h2 id="usage-tokens">Tokens by provider</h2>
            <p className="usage-note">Token counts are measured by each provider. {COST_NOTE}</p>
            <UsageTable
              label="Tokens by provider"
              rows={usage.providers.map((row) => ({ key: row.provider, name: row.provider, totals: row }))}
              footer={usage.providers.length > 1 ? { key: 'all', name: 'All providers', totals: usage.totals } : undefined}
            />
          </section>
          <section aria-labelledby="usage-agents">
            <h2 id="usage-agents">By agent</h2>
            <UsageTable label="Tokens by agent" rows={usage.agents.map((row) => ({ key: `${row.agentId}-${row.provider}`, name: row.agentName, detail: row.provider, totals: row }))} />
          </section>
          <section aria-labelledby="usage-sessions">
            <h2 id="usage-sessions">By conversation</h2>
            <UsageTable label="Tokens by conversation" rows={usage.sessions.map((row) => ({ key: row.sessionId, name: row.agentName, detail: `Last turn ${relativeTime(new Date(row.lastTurnAt), now)}`, totals: row }))} />
          </section>
          <section aria-labelledby="usage-turns">
            <h2 id="usage-turns">Turns</h2>
            <p className="usage-note">The latest {usage.turns.length === 1 ? 'turn' : `${usage.turns.length} turns`} of every agent, newest first.</p>
            <ol className="usage-turns">
              {usage.turns.map((turn) => {
                const cost = formatCost(turn.estimatedCostUsd, 1, turn.estimatedCostUsd === null ? 0 : 1);
                return (
                  <li key={turn.id} className={`outcome-${turn.outcome}`}>
                    <time dateTime={turn.occurredAt} title={new Date(turn.occurredAt).toLocaleString()}>{relativeTime(new Date(turn.occurredAt), now)}</time>
                    <span><strong>{turn.agentName}</strong><small>{turn.provider} · {outcomeLabels[turn.outcome]}</small></span>
                    <TokenSummary tokens={turn.tokens} />
                    <span className={turn.estimatedCostUsd === null ? 'usage-missing' : 'usage-estimate'}>{cost.label}</span>
                  </li>
                );
              })}
            </ol>
          </section>
        </>
      )}
    </>
  );
}

function LimitCard({ reading, now }: { reading: RateLimitReading; now: Date }) {
  const status = limitStatus(reading.status);
  const reset = reading.resetsAt === null ? null : new Date(reading.resetsAt * 1000);
  // After its window ends, what it used no longer says anything.
  const current = !reset || reset.getTime() > now.getTime();
  const used = current ? formatUtilization(reading.utilization) : null;
  return (
    <article className={`usage-limit tone-${current ? status.tone : 'unknown'}`}>
      <header><strong>{limitLabel(reading)}</strong><small>{reading.provider}</small></header>
      <p className="usage-limit-status">{current ? status.label : 'Window ended'}</p>
      {used
        ? <div className="usage-meter" role="meter" aria-label={`${limitLabel(reading)} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((reading.utilization ?? 0) * 100)}><i style={{ width: `${Math.min(100, (reading.utilization ?? 0) * 100)}%` }} /></div>
        : null}
      <p>{used ?? (current ? 'Usage not reported' : 'No reading since it reset')}</p>
      <small>{resetText(reading.resetsAt, now)}</small>
      <small>Reported {relativeTime(new Date(reading.reportedAt), now)}</small>
    </article>
  );
}

function TokenSummary({ tokens }: { tokens: TokenCounts }) {
  return (
    <span className="usage-token-summary">
      <span>In {formatTokens(tokens.input)}</span>
      <span>Out {formatTokens(tokens.output)}</span>
      <span>Cache {formatTokens(tokens.cacheRead)}</span>
    </span>
  );
}

type UsageRow = { key: string; name: string; detail?: string; totals: UsageTotals };

function UsageTable({ label, rows, footer }: { label: string; rows: UsageRow[]; footer?: UsageRow }) {
  return (
    <div className="usage-table">
      <table aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Turns</th>
            <th scope="col">Input</th>
            <th scope="col">Output</th>
            <th scope="col" title="Part of the output">Reasoning</th>
            <th scope="col">Cache read</th>
            <th scope="col">Cache write</th>
            <th scope="col">Total</th>
            <th scope="col" title={COST_NOTE}>Estimated cost</th>
          </tr>
        </thead>
        <tbody>{rows.map((row) => <UsageTableRow key={row.key} row={row} />)}</tbody>
        {footer && <tfoot><UsageTableRow row={footer} /></tfoot>}
      </table>
    </div>
  );
}

function UsageTableRow({ row }: { row: UsageRow }) {
  const { tokens } = row.totals;
  const cost = formatCost(row.totals.estimatedCostUsd, row.totals.turns, row.totals.turnsWithCost);
  const cell = (value: number | null) => <td className={value === null ? 'usage-missing' : undefined}>{formatTokens(value)}</td>;
  return (
    <tr>
      <th scope="row">{row.name}{row.detail && <small>{row.detail}</small>}</th>
      <td>{row.totals.turns}</td>
      {cell(tokens.input)}
      {cell(tokens.output)}
      {cell(tokens.reasoning)}
      {cell(tokens.cacheRead)}
      {cell(tokens.cacheWrite)}
      {cell(totalTokens(tokens))}
      <td className={cost.detail === null && row.totals.turnsWithCost === 0 ? 'usage-missing' : 'usage-estimate'} title={cost.detail ?? undefined}>
        {cost.label}{cost.detail && <small>{cost.detail}</small>}
      </td>
    </tr>
  );
}
