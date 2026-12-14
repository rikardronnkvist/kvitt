import Markdown from 'react-markdown';
import { t } from '../lib/i18n.js';

const components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  img: ({ src, alt }) => src
    ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || t('trip.markdownImage')}</a>
    : <span>{alt}</span>,
};

export default function MarkdownText({ children }) {
  return <div className="markdown-text"><Markdown skipHtml components={components}>{children}</Markdown></div>;
}
