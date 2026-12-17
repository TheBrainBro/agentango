import { createContext, memo, useContext } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { CodeBlock } from './CodeBlock';

const plugins = [remarkGfm];
const InsideLink = createContext(false);

/** Keeps the whole target of a link, because "main.tsx:42" looks like an unsafe protocol and would
 * be removed. Only the web addresses accepted below become links. */
const urlTransform: UrlTransform = (url, key) => (key === 'href' ? url : defaultUrlTransform(url));

// Loading an image would contact another server without asking, so it is only a link. A badge is
// already inside one, and a link cannot contain another.
const ImageLink: Components['img'] = ({ src, alt }) => {
  const insideLink = useContext(InsideLink);
  const address = typeof src === 'string' ? src : '';
  const text = alt || address || 'Image';
  return /^https?:/i.test(address) && !insideLink
    ? <a href={address} target="_blank" rel="noreferrer">{text}</a>
    : <span title={address || undefined}>{text}</span>;
};

const components: Components = {
  // Agents often link to files of the repository. Here those would open Agentango, so they stay as text.
  a: ({ href, title, children }) => (/^(https?:|mailto:)/i.test(href ?? '')
    ? <a href={href} title={title} target="_blank" rel="noreferrer"><InsideLink value={true}>{children}</InsideLink></a>
    : <span title={href}>{children}</span>),
  img: ImageLink,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => <div className="markdown-table"><table>{children}</table></div>,
};

/** Markdown from an agent. HTML in it is shown as text, never added to the page.
 * Memoized because the conversation renders again on every key typed in the composer. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="markdown"><ReactMarkdown remarkPlugins={plugins} urlTransform={urlTransform} components={components}>{text}</ReactMarkdown></div>;
});
