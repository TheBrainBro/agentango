import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Markdown } from './Markdown';
import { TimelineItem } from './TimelineItem';

describe('Markdown', () => {
  it('renders the response of an agent, and leaves the message of the user as it was written', () => {
    const content = '**Done**';
    render(<ol><TimelineItem entry={{ id: '1', type: 'assistant', content }} /><TimelineItem entry={{ id: '2', type: 'user', content }} /></ol>);

    expect(screen.getByText('Done').tagName).toBe('STRONG');
    expect(screen.getByText('**Done**').tagName).toBe('P');
  });

  it('renders tables', () => {
    render(<Markdown text={'| Issue | State |\n| --- | --- |\n| 12 | Open |'} />);

    expect(screen.getByRole('cell', { name: 'Open' })).toBeInTheDocument();
  });

  it('shows HTML as text and never loads images', () => {
    const { container } = render(<Markdown text={'Hi <img src=x onerror=alert(1)>\n\n<script>alert(2)</script>\n\n![Chart](https://example.com/a.png)'} />);

    expect(container.querySelector('img, script')).toBeNull();
    expect(container).toHaveTextContent('<script>alert(2)</script>');
    expect(screen.getByRole('link', { name: 'Chart' })).toHaveAttribute('href', 'https://example.com/a.png');
  });

  it('only links to the web, in a new tab', () => {
    render(<Markdown text={'[Docs](https://example.com) [main.tsx](src/main.tsx) [bad](javascript:alert(1))'} />);

    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('target', '_blank');
    expect(screen.getByText('main.tsx')).toHaveAttribute('title', 'src/main.tsx');
  });

  it('keeps the line of a file link, which looks like a protocol', () => {
    render(<Markdown text="[the entry point](main.tsx:42)" />);

    expect(screen.getByText('the entry point')).toHaveAttribute('title', 'main.tsx:42');
  });

  it('keeps the link of a badge, without another link inside', () => {
    render(<Markdown text="[![Build](https://example.com/badge.svg)](https://example.com/ci)" />);

    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Build' })).toHaveAttribute('href', 'https://example.com/ci');
  });

  it('names an image of the repository that has no description', () => {
    render(<Markdown text="![](docs/canvas.png)" />);

    expect(screen.getByText('docs/canvas.png')).toBeInTheDocument();
  });
});
