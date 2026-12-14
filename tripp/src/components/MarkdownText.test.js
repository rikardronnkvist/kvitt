import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('renders Markdown safely without loading images automatically', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: MarkdownText } = await server.ssrLoadModule('/src/components/MarkdownText.jsx');
    const markdown = '# Rubrik\n\n**Viktigt**\n\n- Ett\n- Två\n\n[Trygg](https://example.com)\n\n[Osäker](javascript:alert(1))\n\n![Bild](https://example.com/image.png)\n\n<img src=x onerror=alert(1)>';
    const html = renderToStaticMarkup(React.createElement(MarkdownText, null, markdown));
    assert.match(html, /<h1>Rubrik<\/h1>/u);
    assert.match(html, /<strong>Viktigt<\/strong>/u);
    assert.match(html, /<ul>.*<li>Ett<\/li>.*<li>Två<\/li>/su);
    assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">Trygg<\/a>/u);
    assert.match(html, /<a href="https:\/\/example\.com\/image\.png"[^>]*>Bild<\/a>/u);
    assert.doesNotMatch(html, /javascript:|<img|onerror/u);
  } finally {
    await server.close();
  }
});

test('renders Markdown tables with formatting and safe links', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: MarkdownText } = await server.ssrLoadModule('/src/components/MarkdownText.jsx');
    const markdown = '| Plats | Info |\n| :--- | ---: |\n| **Berg** | [Länk](https://example.com) |\n| ![Bild](https://example.com/image.png) | [Osäker](javascript:alert(1)) |';
    const html = renderToStaticMarkup(React.createElement(MarkdownText, null, markdown));
    assert.match(html, /<div class="markdown-table"><table>/u);
    assert.match(html, /<thead>.*<th[^>]*>Plats<\/th>.*<th[^>]*>Info<\/th>.*<\/thead>/su);
    assert.match(html, /<tbody>.*<td[^>]*><strong>Berg<\/strong><\/td>.*<a href="https:\/\/example\.com"[^>]*>Länk<\/a>/su);
    assert.match(html, /<a href="https:\/\/example\.com\/image\.png"[^>]*>Bild<\/a>/u);
    assert.doesNotMatch(html, /javascript:|<img/u);
  } finally {
    await server.close();
  }
});

test('shows editable or read-only trip notes', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: TripNotes } = await server.ssrLoadModule('/src/components/TripNotes.jsx');
    const render = (props) => renderToStaticMarkup(React.createElement(TripNotes, props));
    const editable = render({ notes: '**Anteckning**', canEdit: true });
    assert.match(editable, /<strong>Anteckning<\/strong>/u);
    assert.match(editable, /aria-label="Redigera anteckningar"/u);
    const readOnly = render({ notes: null, canEdit: false });
    assert.match(readOnly, /Inga anteckningar ännu/u);
    assert.doesNotMatch(readOnly, /Redigera anteckningar/u);
  } finally {
    await server.close();
  }
});
