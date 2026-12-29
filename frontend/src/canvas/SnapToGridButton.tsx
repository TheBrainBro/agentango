import { ControlButton } from '@xyflow/react';
import { Magnet } from 'lucide-react';

type SnapToGridButtonProps = { active: boolean; onChange: (active: boolean) => void };

export function SnapToGridButton({ active, onChange }: SnapToGridButtonProps) {
  return (
    <ControlButton className="snap-to-grid" aria-label="Snap to grid" aria-pressed={active} title="Snap to grid" onClick={() => onChange(!active)}>
      <Magnet aria-hidden="true" />
    </ControlButton>
  );
}
