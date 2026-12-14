import { describe, expect, it } from 'vitest';

import { commandQuery, isClearCommand, matchCommands } from './commands';

const command = (name: string, aliases: string[] = []) => ({ name, aliases, description: '', argumentHint: '' });
const commands = [command('issue-sync'), command('unslop:unslop'), command('code-review', ['review']), command('sync'), command('clear', ['reset', 'new'])];
const names = (query: string) => matchCommands(commands, query).map(({ name }) => name);

describe('commands', () => {
  it('only looks at a message that is the name of a command', () => {
    expect(commandQuery('/')).toBe('');
    expect(commandQuery('/Code')).toBe('code');
    for (const draft of ['', 'a /code', '/code review', '/code\n']) expect(commandQuery(draft)).toBeNull();
  });

  it('puts first the ones that begin with the text, also by their other names', () => {
    expect(names('')).toHaveLength(commands.length);
    expect(names('sync')).toEqual(['sync', 'issue-sync']);
    expect(names('rev')).toEqual(['code-review']);
    expect(names('new')).toEqual(['clear']);
    expect(names('uns')).toEqual(['unslop:unslop']);
    expect(names('users/me')).toEqual([]);
  });

  it('recognizes the command that empties the conversation', () => {
    expect(isClearCommand('/clear')).toBe(true);
    expect(isClearCommand('/clear tests')).toBe(true);
    expect(isClearCommand('/clear-cache')).toBe(false);
    expect(isClearCommand('use /clear')).toBe(false);
  });
});
