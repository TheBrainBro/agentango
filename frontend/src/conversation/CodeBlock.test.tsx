import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Markdown } from './Markdown';

const writeText = vi.fn();

async function clickCopy(index = 0) {
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Copy code' })[index]); });
}

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Code block', () => {
  it('copies the exact text of its own block, without the last line break', async () => {
    render(<Markdown text={'```sh\nfirst\n```\n\nUse `inline` too.\n\n```python\nif a < b:\n    run("x")\n\n```'} />);
    expect(screen.getAllByRole('button')).toHaveLength(2);

    await clickCopy(1);

    expect(writeText).toHaveBeenCalledExactlyOnceWith('if a < b:\n    run("x")\n');
  });

  it('confirms the copy for a moment', async () => {
    render(<Markdown text={'```\nmake dev\n```'} />);
    await clickCopy();
    expect(screen.getByRole('status')).toHaveTextContent('Copied');

    act(() => { vi.advanceTimersByTime(2000); });

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('keeps the clipboard when the block is empty', async () => {
    render(<Markdown text={'```\n```'} />);
    await clickCopy();

    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('says when the browser does not let it copy', async () => {
    writeText.mockRejectedValue(new Error('Denied'));
    render(<Markdown text={'```\nmake dev\n```'} />);
    await clickCopy();

    expect(screen.getByRole('status')).toHaveTextContent('Could not copy');
  });
});
