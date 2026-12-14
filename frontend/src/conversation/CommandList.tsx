import { useEffect, useRef } from 'react';

import type { ApiCommand } from '../api/contracts';

type CommandListProps = {
  id: string;
  commands: ApiCommand[];
  active: number;
  /** Instead of the commands, while there are none to show. */
  notice: string | null;
  onActiveChange: (index: number) => void;
  onPick: (command: ApiCommand) => void;
};

export function commandOptionId(listId: string, index: number): string {
  return `${listId}-${index}`;
}

/** The commands above the composer. The focus stays in the text. */
export function CommandList({ id, commands, active, notice, onActiveChange, onPick }: CommandListProps) {
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, commands]);

  return (
    <div className="command-list">
      {notice && <p role="status">{notice}</p>}
      <div id={id} role="listbox" aria-label="Commands">
        {commands.map((command, index) => (
          <div
            key={command.name}
            id={commandOptionId(id, index)}
            ref={index === active ? activeRef : undefined}
            role="option"
            aria-selected={index === active}
            // The text would lose the focus.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => { if (index !== active) onActiveChange(index); }}
            onClick={() => onPick(command)}
          >
            <span><strong>/{command.name}</strong> {command.argumentHint && <code>{command.argumentHint}</code>}</span>
            <small>{command.description}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
