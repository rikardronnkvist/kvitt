import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = fileURLToPath(new URL('../../docker-entrypoint.sh', import.meta.url));
let server;
let resolveTagline;

before(async () => {
  server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  ({ resolveTagline } = await server.ssrLoadModule('/src/lib/tagline.js'));
});

after(async () => {
  await server?.close();
});

test('prefers the runtime tagline, then build value, then the translated default', () => {
  assert.equal(resolveTagline('Runtime', 'Build'), 'Runtime');
  assert.equal(resolveTagline('', 'Build'), 'Build');
  assert.equal(resolveTagline('', ''), 'Dela resor, via tripp');
});

test('runtime config safely preserves quotes, newlines and non-ASCII text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tripp-tagline-'));
  const output = join(dir, 'config.js');
  const tagline = 'Resa "på tur"\n\\; window.injected = true; // åäö #';
  try {
    execFileSync('sh', [script, output], { env: { ...process.env, VITE_TAGLINE: tagline } });
    const context = { window: {} };
    runInNewContext(readFileSync(output, 'utf8'), context);
    assert.equal(context.window.__trippConfig.tagline, tagline);
    assert.equal(context.window.injected, undefined);
  } finally {
    rmSync(output, { force: true });
    rmdirSync(dir);
  }
});

test('shows the configured tagline in both the login page and app header', async () => {
  const { default: Login } = await server.ssrLoadModule('/src/pages/Login.jsx');
  const { default: Layout } = await server.ssrLoadModule('/src/components/Layout.jsx');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    globalThis.window = { __trippConfig: { tagline: 'Anpassad reseplanering' } };
    for (const component of [Login, Layout]) {
      const markup = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(component)));
      assert.match(markup, /Anpassad reseplanering/);
    }
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', originalWindow);
  }
});
