import { Gauge } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { AgentangoApi } from '../api/client';

export type SettingsApi = Pick<AgentangoApi, 'settings' | 'changeSettings'>;

const options = Array.from({ length: 20 }, (_, index) => index + 1);

/** How many agents work at once. The backend keeps it, because it applies without the browser. */
export function WorkingLimit({ api }: { api: SettingsApi }) {
  const [limit, setLimit] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let closed = false;
    api.settings()
      .then((settings) => { if (!closed) setLimit(settings.maxWorkingAgents); })
      .catch(() => { if (!closed) setError('The limit could not be loaded. Close Settings and try again.'); });
    return () => { closed = true; };
  }, [api]);

  const change = async (value: number) => {
    const previous = limit;
    setLimit(value);
    setSaving(true);
    setError(null);
    try {
      setLimit((await api.changeSettings({ maxWorkingAgents: value })).maxWorkingAgents);
    } catch {
      setLimit(previous);
      setError('The limit could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="settings-section settings-row">
      <span className="settings-icon"><Gauge size={17} /></span>
      <label htmlFor="working-limit">
        <strong>Agents working at once</strong>
        <small>In all your projects. The others wait in a queue and start on their own. An agent that waits for your answer does not count.</small>
        {error && <small className="field-error" role="alert">{error}</small>}
      </label>
      <select id="working-limit" value={limit ?? ''} disabled={limit === null || saving} onChange={(event) => void change(Number(event.target.value))}>
        {limit === null && <option value="" />}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </section>
  );
}
