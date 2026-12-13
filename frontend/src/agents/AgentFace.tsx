import type { AgentStatus } from '../types/canvas';

/* Neither green nor red: those are the states Working and Blocked. */
const hues = [252, 212, 190, 38, 22, 328, 284, 230];

/** FNV-1a. The same id always gives the same face. */
function hash(value: string): number {
  let result = 0x811c9dc5;
  for (const character of value) result = Math.imul(result ^ character.codePointAt(0)!, 0x01000193);
  return (result ^ (result >>> 15)) >>> 0;
}

export function faceTraits(seed: string) {
  const value = hash(seed);
  return { hue: hues[value % 8], head: (value >>> 3) % 4, antenna: (value >>> 5) % 3, ears: (value >>> 8) % 3, eyes: (value >>> 11) % 3, mouth: (value >>> 14) % 3 };
}

const heads = [
  <rect key="square" x="8" y="11" width="32" height="30" rx="8" />,
  <rect key="round" x="8" y="11" width="32" height="30" rx="15" />,
  <path key="jaw" d="M15 11h18a7 7 0 0 1 7 7v12a11 11 0 0 1-11 11H19A11 11 0 0 1 8 30V18a7 7 0 0 1 7-7Z" />,
  <path key="dome" d="M24 11a16 16 0 0 1 16 16v9a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5v-9a16 16 0 0 1 16-16Z" />,
];

const antennas = [
  { stem: 'M24 12V6', tips: [[24, 5]] },
  { stem: 'M17 13l-3-6M31 13l3-6', tips: [[13.5, 6], [34.5, 6]] },
  { stem: 'M26 12l5-6', tips: [[32, 5]] },
];

const ears = [
  <path key="plates" d="M4 22h4v10H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 22Zm40 0h-4v10h4a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 44 22Z" />,
  <path key="knobs" d="M8 23a4 4 0 0 0 0 8ZM40 23a4 4 0 0 1 0 8Z" />,
  null,
];

const openEyes = [
  (x: number) => <circle key={x} cx={x} cy="26" r="2.7" />,
  (x: number) => <rect key={x} x={x - 2.3} y="23.7" width="4.6" height="4.6" rx="1.2" />,
  (x: number) => <rect key={x} x={x - 1.8} y="22.5" width="3.6" height="7" rx="1.8" />,
];

const mouths = [
  <path key="line" d="M20 37h8" />,
  <path key="grille" d="M19 36v2M24 36v2M29 36v2" />,
  <path key="smile" d="M20 36q4 2.6 8 0" />,
];

type AgentFaceProps = {
  /** The id of the agent, so a new name keeps its face. */
  seed: string;
  status: AgentStatus;
  className?: string;
};

/** The robot of an agent. Its shape and color say which agent it is, and its eyes what it does:
 * they move while it works, sleep when it is idle and stare when it needs the user. */
export function AgentFace({ seed, status, className = '' }: AgentFaceProps) {
  const traits = faceTraits(seed);
  const antenna = antennas[traits.antenna];
  return (
    <svg className={`agent-face is-${status.toLowerCase()} ${className}`} style={{ color: `hsl(${traits.hue} 62% 66%)` }} viewBox="0 0 48 48" aria-hidden="true">
      <path d={antenna.stem} stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      {antenna.tips.map(([x, y]) => <circle key={x} className="face-signal" cx={x} cy={y} r="2.8" />)}
      <g fill="currentColor">
        <g opacity=".7">{ears[traits.ears]}</g>
        {heads[traits.head]}
      </g>
      <rect x="12" y="18" width="24" height="15" rx="6.5" fill="#12151c" />
      <g className="face-mouth">{mouths[traits.mouth]}</g>
      {status === 'Idle' && <path className="face-closed-eyes" d="M16.5 25.5q2.5 2.6 5 0M26.5 25.5q2.5 2.6 5 0" />}
      {status === 'Working' && <g className="face-eyes">{[19, 29].map(openEyes[traits.eyes])}</g>}
      {status === 'Blocked' && (
        <g className="face-eyes">
          {[19, 29].map((x) => <circle key={x} cx={x} cy="25.5" r="4.2" />)}
          {[19, 29].map((x) => <circle key={`pupil-${x}`} className="face-pupil" cx={x} cy="25.5" r="1.7" />)}
        </g>
      )}
    </svg>
  );
}
