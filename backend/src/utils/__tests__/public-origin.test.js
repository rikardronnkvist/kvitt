import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { configureLocalTripp } from '../devbox-mode.js';
import {
  getCorsAllowedOrigins, getFrontendPublicOrigin, getPasskeyOrigins, getTrippPublicOrigin, validatePublicOrigins,
} from '../public-origin.js';

const execFileAsync = promisify(execFile);
const entrypoint = new URL('../../index.js', import.meta.url).pathname;

afterEach(() => vi.unstubAllEnvs());

describe('local Tripp development configuration', () => {
  it('enables Tripp and configures both local passkey origins by default', () => {
    const env = {};
    configureLocalTripp(env);
    expect(env).toEqual({
      TRIPP_ENABLED: 'true',
      TRIPP_PUBLIC_ORIGIN: 'http://localhost:5174',
      PASSKEY_ORIGIN: 'http://localhost:5173,http://localhost:5174',
    });
  });

  it('respects explicit Tripp settings and does not duplicate its passkey origin', () => {
    const env = {
      TRIPP_ENABLED: 'false',
      TRIPP_PUBLIC_ORIGIN: 'https://tripp.example',
      PASSKEY_ORIGIN: 'https://kvitt.example, http://localhost:5174',
    };
    configureLocalTripp(env);
    expect(env).toEqual({
      TRIPP_ENABLED: 'false',
      TRIPP_PUBLIC_ORIGIN: 'https://tripp.example',
      PASSKEY_ORIGIN: 'https://kvitt.example, http://localhost:5174',
    });
  });

  it('adds the local Tripp origin to an existing passkey origin', () => {
    const env = { PASSKEY_ORIGIN: 'http://localhost:5173' };
    configureLocalTripp(env);
    expect(env.PASSKEY_ORIGIN).toBe('http://localhost:5173,http://localhost:5174');
  });
});

describe('public origin configuration', () => {
  it('uses explicit origins and falls back to the passkey list', () => {
    vi.stubEnv('PASSKEY_ORIGIN', 'https://kvitt.example, https://tripp.example');
    vi.stubEnv('FRONTEND_PUBLIC_ORIGIN', 'https://links.example');
    vi.stubEnv('TRIPP_PUBLIC_ORIGIN', 'https://tripp.example');
    vi.stubEnv('CORS_ALLOWED_ORIGINS', 'https://cors.example');
    expect(getPasskeyOrigins()).toEqual(['https://kvitt.example', 'https://tripp.example']);
    expect(getFrontendPublicOrigin()).toBe('https://links.example');
    expect(getTrippPublicOrigin()).toBe('https://tripp.example');
    expect(getCorsAllowedOrigins()).toEqual(['https://cors.example']);
    vi.stubEnv('FRONTEND_PUBLIC_ORIGIN', '');
    vi.stubEnv('TRIPP_PUBLIC_ORIGIN', '');
    vi.stubEnv('CORS_ALLOWED_ORIGINS', '');
    expect(getFrontendPublicOrigin()).toBe('https://kvitt.example');
    expect(getCorsAllowedOrigins()).toEqual(getPasskeyOrigins());
    expect(getTrippPublicOrigin()).toBeNull();
    vi.stubEnv('PASSKEY_ORIGIN', '');
    vi.stubEnv('FRONTEND_PORT', '8080');
    expect(getFrontendPublicOrigin()).toBe('http://localhost:8080');
  });

  it.each([
    ['PASSKEY_ORIGIN', 'https://one.example,'],
    ['PASSKEY_ORIGIN', 'https://one.example/path'],
    ['PASSKEY_ORIGIN', 'http://localhost.evil.example'],
    ['FRONTEND_PUBLIC_ORIGIN', 'https://example.com/'],
    ['FRONTEND_PUBLIC_ORIGIN', 'https://example.com?x=1'],
    ['FRONTEND_PUBLIC_ORIGIN', 'https://one.example,other.example'],
    ['TRIPP_PUBLIC_ORIGIN', 'https://user:pass@example.com'],
    ['TRIPP_PUBLIC_ORIGIN', 'https://example.com\\@evil.example'],
    ['TRIPP_PUBLIC_ORIGIN', 'https://@example.com'],
    ['CORS_ALLOWED_ORIGINS', 'not-an-origin'],
  ])('rejects invalid %s: %s', (name, value) => {
    vi.stubEnv(name, value);
    expect(() => validatePublicOrigins()).toThrow(name);
  });

  it('fails startup before listening when configuration is invalid', async () => {
    await expect(execFileAsync(process.execPath, [entrypoint], {
      env: { ...process.env, DB_PATH: ':memory:', JWT_SECRET: 'test-secret', PASSKEY_ORIGIN: 'https://example.com/' },
    })).rejects.toMatchObject({ stderr: expect.stringContaining('PASSKEY_ORIGIN') });
  });
});

describe('backend CORS', () => {
  let child;
  afterAll(() => {
    if (child && child.exitCode === null) child.kill();
  });

  it('reflects listed origins only and accepts requests without Origin', async () => {
    const probe = createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
    child = spawn(process.execPath, [entrypoint], {
      env: {
        ...process.env, PORT: String(port), DB_PATH: ':memory:', JWT_SECRET: 'test-secret',
        PASSKEY_ORIGIN: 'https://kvitt.example,https://tripp.example',
        CORS_ALLOWED_ORIGINS: 'https://kvitt.example,https://tripp.example',
        FRONTEND_PUBLIC_ORIGIN: '', TRIPP_PUBLIC_ORIGIN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Backend startup timed out')), 10000);
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`Backend exited: ${code}`)));
      child.stdout.on('data', (data) => {
        if (data.toString().includes('listening on port')) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    for (const [origin, expected] of [
      ['https://tripp.example', 'https://tripp.example'],
      ['https://evil.example', null],
      [null, null],
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`, { headers: origin ? { Origin: origin } : {} });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(expected);
    }
    const preflight = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://tripp.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://tripp.example');
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
  });
});
