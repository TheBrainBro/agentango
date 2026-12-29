import { ROUND_CHOICES } from './relationship';

/** How many times the work can go back in a cycle. */
export function RoundsField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="rounds-field">
      <label htmlFor="relationship-rounds">Rounds at most</label>
      <select id="relationship-rounds" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {ROUND_CHOICES.map((rounds) => <option key={rounds} value={rounds}>{rounds}</option>)}
      </select>
    </div>
  );
}
