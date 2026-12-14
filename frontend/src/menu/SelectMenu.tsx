import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { MenuPanel } from './Menu';

export type SelectOption = {
  value: string;
  name: string;
  description?: string;
  /** Why it cannot be chosen now. It also disables it. */
  disabledReason?: string;
  /** Hidden behind "More" until the user asks for it. */
  secondary?: boolean;
};

type SelectMenuProps = {
  label: string;
  value: string;
  options: SelectOption[];
  icon?: ReactNode;
  moreLabel?: string;
  /** A line at the end of the menu. */
  note?: string;
  onChange: (value: string) => void;
};

const MARGIN = 8;
const MIN_HEIGHT = 220;

/** Below the button, or above it when there is more room there. */
function placeMenu(button: DOMRect): CSSProperties {
  const below = window.innerHeight - button.bottom - MARGIN * 2;
  const above = button.top - MARGIN * 2;
  const opensUp = below < MIN_HEIGHT && above > below;
  return {
    left: Math.max(MARGIN, Math.min(button.left, window.innerWidth - 288 - MARGIN)),
    maxHeight: opensUp ? above : below,
    ...(opensUp ? { bottom: window.innerHeight - button.top + 6 } : { top: button.bottom + 6 }),
  };
}

/** A compact choice between options that need more than a name. */
export function SelectMenu({ label, value, options, icon, moreLabel = 'More', note, onChange }: SelectMenuProps) {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const [showsMore, setShowsMore] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const firstSecondaryRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const current = options.find((option) => option.value === value);
  const secondary = options.filter((option) => option.secondary);
  const open = style !== null;

  const show = () => {
    setShowsMore(Boolean(current?.secondary));
    setStyle(placeMenu(buttonRef.current!.getBoundingClientRect()));
  };

  const close = () => {
    if (document.activeElement?.closest('[role="menu"]')?.id === menuId) buttonRef.current?.focus();
    setStyle(null);
  };

  useEffect(() => {
    if (!open) return;
    // The menu does not move with its button.
    const hide = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      // Otherwise the focus would be lost with the menu.
      if (document.activeElement?.closest('[role="menu"]')?.id === menuId) buttonRef.current?.focus({ preventScroll: true });
      setStyle(null);
    };
    window.addEventListener('resize', hide);
    window.addEventListener('wheel', hide, { passive: true });
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('wheel', hide);
    };
  }, [open, menuId]);

  const renderOption = (option: SelectOption, ref?: typeof firstSecondaryRef) => (
    <button
      key={option.value}
      ref={ref}
      type="button"
      role="menuitemradio"
      tabIndex={-1}
      aria-checked={option.value === value}
      aria-disabled={option.disabledReason ? true : undefined}
      onClick={() => {
        if (option.disabledReason) return;
        close();
        if (option.value !== value) onChange(option.value);
      }}
    >
      <span className="select-option">
        <span>{option.name}</span>
        {(option.disabledReason ?? option.description) && <small>{option.disabledReason ?? option.description}</small>}
      </span>
      {option.value === value && <Check size={15} aria-hidden="true" />}
    </button>
  );

  return (
    <div className="menu-button" data-menu-owner>
      <button
        ref={buttonRef}
        type="button"
        className="select-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${label}: ${current?.name ?? value}`}
        title={label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          show();
        }}
      >
        {icon}
        <span>{current?.name ?? value}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <MenuPanel id={menuId} label={label} className="select-menu" style={style} floating onClose={close}>
          {options.filter((option) => !option.secondary).map((option) => renderOption(option))}
          {secondary.length > 0 && !showsMore && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="select-more"
              onClick={() => {
                setShowsMore(true);
                requestAnimationFrame(() => firstSecondaryRef.current?.focus());
              }}
            >
              {moreLabel} <ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
          {showsMore && <div className="select-secondary" role="group" aria-label={moreLabel}>{secondary.map((option, index) => renderOption(option, index === 0 ? firstSecondaryRef : undefined))}</div>}
          {note && <p className="select-note">{note}</p>}
        </MenuPanel>
      )}
    </div>
  );
}
