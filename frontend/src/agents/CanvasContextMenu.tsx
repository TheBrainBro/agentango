import { Menu, type MenuItem } from '../menu/Menu';
import { clampContextMenuPosition } from './creation';

type CanvasContextMenuProps = {
  clientX: number;
  clientY: number;
  items: MenuItem[];
  onClose: () => void;
};

export function CanvasContextMenu({ clientX, clientY, items, onClose }: CanvasContextMenuProps) {
  return (
    <Menu
      className="canvas-context-menu"
      label="Canvas actions"
      items={items}
      style={clampContextMenuPosition(clientX, clientY, window.innerWidth, window.innerHeight, items.length)}
      onClose={onClose}
    />
  );
}
