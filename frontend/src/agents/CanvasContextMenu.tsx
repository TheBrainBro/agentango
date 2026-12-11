import { useEffect } from 'react';
import { Plus } from 'lucide-react';

import { clampContextMenuPosition } from './creation';

type CanvasContextMenuProps = {
  clientX: number;
  clientY: number;
  onCreate: () => void;
  onClose: () => void;
};

export function CanvasContextMenu({
  clientX,
  clientY,
  onCreate,
  onClose,
}: CanvasContextMenuProps) {
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onClose]);

  const position = clampContextMenuPosition(
    clientX,
    clientY,
    window.innerWidth,
    window.innerHeight,
  );

  return (
    <div
      className="canvas-context-menu"
      role="menu"
      aria-label="Canvas actions"
      style={position}
    >
      <button role="menuitem" autoFocus onClick={onCreate}>
        <Plus size={16} />
        Create agent here
      </button>
    </div>
  );
}

