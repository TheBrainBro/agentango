import { useEffect, useState } from 'react';

import type { Promotion } from '../api/contracts';
import { REFRESH_MILLISECONDS } from './ChangesTab';
import { PromotionsPanel, type PromotionsApi } from './PromotionsPanel';

type PromotionsTabProps = {
  api: PromotionsApi;
  projectId: string;
  agentId: string;
  /** What the event stream says of the promotions, newer than the last review. */
  promotions: Promotion[];
  onPromotionChange: (promotion: Promotion) => void;
};

/** The environments of the codebase of the agent, and what each promotion would move to the next one. */
export function PromotionsTab({ api, projectId, agentId, promotions, onPromotionChange }: PromotionsTabProps) {
  // Grows each time GitHub is asked again.
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setRevision((value) => value + 1), REFRESH_MILLISECONDS);
    return () => window.clearInterval(timer);
  }, [projectId, agentId]);

  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Promotions">
      <PromotionsPanel
        api={api}
        projectId={projectId}
        agentId={agentId}
        revision={revision}
        promotions={promotions}
        onPromotionChange={onPromotionChange}
        onRefresh={() => setRevision((value) => value + 1)}
      />
    </div>
  );
}
