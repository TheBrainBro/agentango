import { AgentFace } from '../agents/AgentFace';
import type { AgentGroup } from '../api/contracts';
import { relationshipPath, returnPath } from '../canvas/edgePath';
import { AGENT_HEIGHT, AGENT_WIDTH } from '../canvas/layout';
import { groupBounds } from './group';

const MARGIN = 48;
const FACE = 64;

/** The shape of a group, drawn like in the canvas. */
export function GroupPreview({ agents, relationships }: AgentGroup) {
  if (agents.length === 0) return null;
  const { x, y, width, height } = groupBounds(agents);
  const places = new Map(agents.map((agent) => [agent.key, agent]));
  // The way back goes under the cards.
  const goesUnder = relationships.some(({ kind, maxRounds }) => kind === 'handoff' && maxRounds);
  return (
    <svg className="group-preview" viewBox={`${x - MARGIN} ${y - MARGIN} ${width + MARGIN * 2} ${height + MARGIN * (goesUnder ? 3 : 2)}`} aria-hidden="true">
      {relationships.map((relationship) => {
        const { kind, maxRounds } = relationship;
        const source = places.get(relationship.source);
        const target = places.get(relationship.target);
        if (!source || !target) return null;
        const points = { sourceX: source.x + AGENT_WIDTH, sourceY: source.y + AGENT_HEIGHT / 2, targetX: target.x, targetY: target.y + AGENT_HEIGHT / 2 };
        const { path, labelX, labelY } = maxRounds && kind === 'handoff' ? returnPath(points) : relationshipPath(kind, points, Boolean(maxRounds));
        return (
          <g key={`${relationship.source}/${relationship.target}/${kind}`} className={`preview-arrow kind-${kind}`}>
            <path d={path} />
            <path className="preview-head" d={`M ${points.targetX - 16} ${points.targetY - 11} L ${points.targetX} ${points.targetY} L ${points.targetX - 16} ${points.targetY + 11}`} />
            {maxRounds && kind === 'review' && <path className="preview-head" d={`M ${points.sourceX + 16} ${points.sourceY - 11} L ${points.sourceX} ${points.sourceY} L ${points.sourceX + 16} ${points.sourceY + 11}`} />}
            {maxRounds && <><rect x={labelX - 34} y={labelY - 20} width={68} height={40} rx={20} /><text x={labelX} y={labelY + 9}>↺ {maxRounds}</text></>}
          </g>
        );
      })}
      {agents.map((agent) => (
        <g key={agent.key} className="preview-agent" transform={`translate(${agent.x} ${agent.y})`}>
          <rect width={AGENT_WIDTH} height={AGENT_HEIGHT} rx={24} />
          <foreignObject x={(AGENT_WIDTH - FACE) / 2} y={18} width={FACE} height={FACE}><AgentFace seed={agent.key} status="Idle" /></foreignObject>
          <text x={AGENT_WIDTH / 2} y={118}>{agent.name.length > 15 ? `${agent.name.slice(0, 14)}…` : agent.name}</text>
        </g>
      ))}
    </svg>
  );
}
