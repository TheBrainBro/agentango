import { Layers3 } from 'lucide-react';

export function EnvironmentsTab() {
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Environments">
      <section className="environment-empty">
        <span className="environment-empty-icon"><Layers3 size={20} /></span>
        <h2>No environments configured</h2>
        <p>Environments describe where this project's changes can move, such as testing or production. Each project can define its own workflow.</p>
        <small>Environment configuration will be available in a later release.</small>
      </section>
    </div>
  );
}

