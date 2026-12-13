import type { LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export type MenuItem = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** Why the item cannot be used now. It also disables it. */
  disabledReason?: string;
  danger?: boolean;
};

type MenuProps = {
  id?: string;
  label: string;
  items: MenuItem[];
  className?: string;
  style?: CSSProperties;
  onClose: () => void;
};

/** A list of commands moved with the arrow keys. It takes the focus when it opens, and closes with
 * Escape, Tab or a press anywhere else. */
export function Menu({ id, label, items, className = '', style, onClose }: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, []);

  useEffect(() => {
    // The canvas stops some pointer events, so listen before they reach it.
    const closeOutside = (event: PointerEvent) => {
      const owner = menuRef.current?.closest('[data-menu-owner]') ?? menuRef.current;
      if (!owner?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', closeOutside, true);
    return () => window.removeEventListener('pointerdown', closeOutside, true);
  }, [onClose]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return onClose();
    if (event.key === 'Escape') {
      // Only the menu closes, not the dialog around it.
      event.stopPropagation();
      return onClose();
    }
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div ref={menuRef} id={id} className={`menu ${className}`} role="menu" aria-label={label} style={style} onKeyDown={handleKeyDown}>
      {items.map(({ label: itemLabel, icon: Icon, onSelect, disabledReason, danger }) => (
        <button
          key={itemLabel}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={danger ? 'danger-ghost' : undefined}
          // Not "disabled", so the keyboard and the tooltip still reach the reason.
          aria-disabled={disabledReason ? true : undefined}
          title={disabledReason}
          onClick={() => {
            if (disabledReason) return;
            onClose();
            onSelect();
          }}
        >
          <Icon size={16} aria-hidden="true" />
          {itemLabel}
        </button>
      ))}
    </div>
  );
}

type MenuButtonProps = {
  label: string;
  items: MenuItem[];
  className?: string;
  /** Replaces the accessible name when the button only has an icon. */
  iconOnly?: boolean;
  children: ReactNode;
};

export function MenuButton({ label, items, className, iconOnly = false, children }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = () => {
    // Before the item runs, so a dialog that it opens gives the focus back to this button.
    if (document.activeElement?.closest('[role="menu"]')?.id === menuId) buttonRef.current?.focus();
    setOpen(false);
  };

  return (
    <div className="menu-button" data-menu-owner>
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </button>
      {open && <Menu id={menuId} label={label} items={items} onClose={close} />}
    </div>
  );
}
