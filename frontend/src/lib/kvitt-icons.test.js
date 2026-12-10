import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build, createServer, preview } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const iconDir = join(root, 'public/kvitt');

async function checkIcons(server, names) {
  const { port } = server.httpServer.address();
  for (const name of names) {
    const response = await fetch(`http://127.0.0.1:${port}/${name}?test=1`);
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get('content-type'), /^image\//, name);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(join(iconDir, name)), name);
  }
}

test('Kvitt icons are served from root in development and production builds', async () => {
  const names = await readdir(iconDir);
  assert.ok(names.includes('favicon.ico'));
  const outDir = await mkdtemp(join(tmpdir(), 'kvitt-icons-'));
  let devServer;
  let previewServer;
  try {
    devServer = await createServer({
      root,
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0 },
    });
    await devServer.listen();
    await checkIcons(devServer, names);
    await devServer.close();
    devServer = undefined;

    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    await assert.rejects(readdir(join(outDir, 'kvitt')), { code: 'ENOENT' });
    previewServer = await preview({
      root,
      logLevel: 'silent',
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0 },
    });
    await checkIcons(previewServer, names);
  } finally {
    await devServer?.close();
    if (previewServer) {
      await new Promise((resolve, reject) => {
        previewServer.httpServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
    await rm(outDir, { recursive: true, force: true });
  }
});
