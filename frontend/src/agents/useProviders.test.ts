import { act, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ApiProvider } from '../api/contracts';
import { fixtureProvider } from '../test/fixtures';
import { selectedAfterCheck } from './providers';
import { useProviders } from './useProviders';

const claude = fixtureProvider();
const codex = fixtureProvider({ id: 'codex', name: 'Codex' });
const signedOutClaude = { ...claude, authenticated: false };
const signedOutCodex = { ...codex, authenticated: false };

function renderProviders(providers: ReturnType<typeof vi.fn>, choosing = false) {
  const api = { providers } as unknown as Parameters<typeof useProviders>[0];
  const onChecked = vi.fn();
  const onError = vi.fn();
  const hook = renderHook((props: { choosing: boolean }) => useProviders(api, { ...props, onChecked, onError }), { initialProps: { choosing } });
  return { ...hook, onChecked, onError };
}

describe('the providers of this computer', () => {
  it('are checked again when the user starts to choose and one is not ready', async () => {
    const load = vi.fn().mockResolvedValueOnce([claude, signedOutCodex]).mockResolvedValue([claude, codex]);
    const { result, rerender, onChecked } = renderProviders(load);
    await waitFor(() => expect(result.current.providers).toEqual([claude, signedOutCodex]));
    fireEvent.focus(window);
    expect(load).toHaveBeenCalledOnce();

    rerender({ choosing: true });

    await waitFor(() => expect(result.current.providers).toEqual([claude, codex]));
    expect(onChecked).toHaveBeenLastCalledWith(['Claude Code'], [claude, codex]);
    fireEvent.focus(window);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('are checked again when the user comes back from the terminal', async () => {
    const load = vi.fn().mockResolvedValueOnce([signedOutCodex]).mockResolvedValue([codex]);
    const { result } = renderProviders(load, true);
    await waitFor(() => expect(result.current.providers).toEqual([signedOutCodex]));
    expect(load).toHaveBeenCalledOnce();

    fireEvent.focus(window);

    await waitFor(() => expect(result.current.providers).toEqual([codex]));
  });

  it('are checked once more when the user comes back during a check', async () => {
    let answer: (providers: ApiProvider[]) => void = () => undefined;
    const load = vi.fn().mockReturnValueOnce(new Promise<ApiProvider[]>((resolve) => { answer = resolve; })).mockResolvedValue([codex]);
    const { result } = renderProviders(load, true);
    fireEvent.focus(window);
    fireEvent.focus(window);
    expect(load).toHaveBeenCalledOnce();

    await act(async () => answer([signedOutCodex]));

    await waitFor(() => expect(result.current.providers).toEqual([codex]));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('are remembered as usable after several checks in which they are not', async () => {
    const load = vi.fn().mockResolvedValueOnce([claude, signedOutCodex]).mockResolvedValueOnce([signedOutClaude, signedOutCodex]).mockResolvedValue([signedOutClaude, codex]);
    const { onChecked } = renderProviders(load, true);
    for (const checks of [1, 2, 3]) {
      await waitFor(() => expect(onChecked).toHaveBeenCalledTimes(checks));
      await act(async () => undefined);
      if (checks < 3) fireEvent.focus(window);
    }
    expect(onChecked).toHaveBeenLastCalledWith(['Claude Code'], [signedOutClaude, codex]);
  });

  it('stay as they were when a later check fails', async () => {
    const load = vi.fn().mockResolvedValueOnce([claude, signedOutCodex]).mockRejectedValue(new Error('Offline'));
    const { result, onError } = renderProviders(load, true);
    await waitFor(() => expect(result.current.providers).toHaveLength(2));

    await act(async () => { fireEvent.focus(window); });

    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.providers).toEqual([claude, signedOutCodex]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('say that the first check failed, and can be checked again', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([claude]);
    const { result, onError } = renderProviders(load, true);
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());

    fireEvent.focus(window);

    await waitFor(() => expect(result.current.providers).toEqual([claude]));
  });
});

describe('the selected provider after a check', () => {
  it.each([
    ['takes the first one that is ready', 'Claude Code', [], [signedOutClaude, codex], 'Codex'],
    ['keeps the choice of the user when another one becomes ready', 'Codex', ['Codex'], [claude, codex], 'Codex'],
    ['keeps the choice of the user when it stops being ready', 'Claude Code', ['Claude Code', 'Codex'], [signedOutClaude, codex], 'Claude Code'],
    ['stays when none is ready', 'Claude Code', [], [signedOutClaude], 'Claude Code'],
  ])('%s', (_case, selected, usable, after, expected) => {
    expect(selectedAfterCheck(selected, usable, after)).toBe(expected);
  });
});
