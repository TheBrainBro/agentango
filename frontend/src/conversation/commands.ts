import type { ApiCommand } from '../api/contracts';

/** What the user writes after `/` while the message is only the name of a command, or null. */
export function commandQuery(draft: string): string | null {
  return /^\/(\S*)$/.exec(draft)?.[1].toLowerCase() ?? null;
}

/** The commands for what the user writes, the ones that begin with it first. */
export function matchCommands(commands: ApiCommand[], query: string): ApiCommand[] {
  const rank = ({ name, aliases }: ApiCommand) => {
    const names = [name, ...aliases].map((item) => item.toLowerCase());
    if (names.includes(query)) return 0;
    if (names.some((item) => item.startsWith(query))) return 1;
    // A word inside the name, like the skill of a plugin in "plugin:skill".
    if (names.some((item) => item.split(/[:_-]/).some((word) => word.startsWith(query)))) return 2;
    return names.some((item) => item.includes(query)) ? 3 : null;
  };
  return commands
    .map((command) => ({ command, position: rank(command) }))
    .filter((item): item is { command: ApiCommand; position: number } => item.position !== null)
    .sort((left, right) => left.position - right.position)
    .map(({ command }) => command);
}

/** Claude Code would forget the conversation without saying it, so Agentango closes it instead. */
export function isClearCommand(instruction: string): boolean {
  return /^\/clear(\s|$)/.test(instruction);
}
