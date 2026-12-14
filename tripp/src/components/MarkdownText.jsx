import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { t } from '../lib/i18n.js';

const components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  img: ({ src, alt }) => src
    ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || t('trip.markdownImage')}</a>
    : <span>{alt}</span>,
  table: ({ node: _node, ...props }) => <div className="markdown-table"><table {...props} /></div>,
};

export default function MarkdownText({ children }) {
  return <div className="markdown-text"><Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown></div>;
}
