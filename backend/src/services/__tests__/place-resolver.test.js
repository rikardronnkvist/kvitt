import { EventEmitter } from 'node:events';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { PlaceResolutionError, resolvePlace } from '../place-resolver.js';

const longUrl = 'https://www.google.com/maps/place/R%C3%A4ksm%C3%B6rg%C3%A5s+%C3%96st/@59.1,18.2,12z/data=!3d59.123456!4d18.654321';

function mockTransport(locations, records = [{ address: '8.8.8.8', family: 4 }], lookupOptions = { all: true }) {
  const resolvedAddresses = [];
  const lookupImpl = vi.fn((_hostname, _options, callback) => callback(null, records));
  const requestImpl = vi.fn((options, onResponse) => {
    const request = new EventEmitter();
    request.end = () => {
      options.lookup(options.hostname, lookupOptions, (error, addresses, family) => {
        if (error) return request.emit('error', error);
        resolvedAddresses.push(family ? { address: addresses, family } : addresses);
        const next = locations.shift();
        if (next instanceof Error) return request.emit('error', next);
        const response = Readable.from([]);
        response.statusCode = 302;
        response.headers = { location: next };
        onResponse(response);
      });
    };
    return request;
  });
  return { lookupImpl, requestImpl, resolvedAddresses };
}

describe('place resolver', () => {
  it('decodes Swedish place names and prefers place coordinates over map coordinates', async () => {
    expect(await resolvePlace(longUrl)).toEqual({
      name: 'Räksmörgås Öst', lat: 59.123456, lng: 18.654321, url: longUrl,
    });
    expect(await resolvePlace('https://google.se/maps/@-12.5,33.2,15z'))
      .toEqual({ lat: -12.5, lng: 33.2, url: 'https://google.se/maps/@-12.5,33.2,15z' });
  });

  it('parses decimal coordinates and rejects invalid ranges and malformed input', async () => {
    expect(await resolvePlace(' 59.123456, -18.5 ')).toEqual({ lat: 59.123456, lng: -18.5 });
    expect(await resolvePlace('+59.5, -.5')).toEqual({ lat: 59.5, lng: -0.5 });
    for (const input of ['91, 0', '0, -181', '1, 2 extra', 'https://evil.example/maps/@1,2', 'https://google.com.evil.example/maps/@1,2', 'http://google.com/maps/@1,2', 'https://google.com:444/maps/@1,2', 'https://maps.app.goo.gl.evil.example/abc', 'https://user@maps.app.goo.gl/abc', 'https://maps.app.goo.gl:444/abc']) {
      await expect(resolvePlace(input)).rejects.toBeInstanceOf(PlaceResolutionError);
    }
  });

  it('follows a short link manually without requesting the destination', async () => {
    const transport = mockTransport([longUrl]);
    expect(await resolvePlace('https://maps.app.goo.gl/abc', transport)).toEqual({
      name: 'Räksmörgås Öst', lat: 59.123456, lng: 18.654321, url: longUrl,
    });
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
    expect(transport.requestImpl.mock.calls[0][0]).toEqual(expect.objectContaining({
      hostname: 'maps.app.goo.gl', path: '/abc', servername: 'maps.app.goo.gl',
      agent: false, signal: expect.any(AbortSignal),
    }));
    expect(transport.resolvedAddresses).toEqual([[{ address: '8.8.8.8', family: 4 }]]);
    expect(transport.lookupImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects redirects to non-Google hosts without requesting them', async () => {
    const transport = mockTransport(['https://evil.example/maps/@1,2']);
    await expect(resolvePlace('https://goo.gl/maps/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects insecure redirects and failed or timed-out short-link requests', async () => {
    const transport = mockTransport(['http://google.com/maps/@1,2', new Error('Timed out')]);
    await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
    await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(transport.requestImpl).toHaveBeenCalledTimes(2);
  });

  it('allows at most three redirects', async () => {
    const success = mockTransport(['/second', '/third', longUrl]);
    await expect(resolvePlace('https://maps.app.goo.gl/first', success)).resolves.toMatchObject({ lat: 59.123456 });
    const looping = mockTransport(['/next', '/next', '/next']);
    await expect(resolvePlace('https://maps.app.goo.gl/first', looping)).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(looping.requestImpl).toHaveBeenCalledTimes(3);
    expect(looping.lookupImpl).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['127.0.0.1', 4], ['10.0.0.1', 4], ['169.254.169.254', 4], ['198.18.0.1', 4],
    ['::1', 6], ['fe90::1', 6], ['::ffff:7f00:1', 6], ['2001:db8::1', 6], ['2002::1', 6], ['64:ff9b::7f00:1', 6],
  ])('rejects a DNS response containing special address %s', async (address, family) => {
    const transport = mockTransport([longUrl], [{ address: '8.8.8.8', family: 4 }, { address, family }]);
    await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(transport.resolvedAddresses).toEqual([]);
  });

  it('pins validated IPv4 and IPv6 addresses to the connection', async () => {
    const records = [{ address: '8.8.8.8', family: 4 }, { address: '2001:4860:4860::8888', family: 6 }];
    const transport = mockTransport([longUrl], records);
    await expect(resolvePlace('https://maps.app.goo.gl./abc', transport)).resolves.toMatchObject({ lat: 59.123456 });
    expect(transport.resolvedAddresses).toEqual([records]);
    expect(transport.lookupImpl).toHaveBeenCalledTimes(1);
    expect(transport.lookupImpl.mock.calls[0][0]).toBe('maps.app.goo.gl');
  });

  it('respects the address family requested by the HTTPS client', async () => {
    const records = [{ address: '8.8.8.8', family: 4 }, { address: '2001:4860:4860::8888', family: 6 }];
    const transport = mockTransport([longUrl], records, { family: 6 });
    await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).resolves.toMatchObject({ lat: 59.123456 });
    expect(transport.resolvedAddresses).toEqual([{ address: '2001:4860:4860::8888', family: 6 }]);

    const missing = mockTransport([longUrl], [records[0]], { family: 6 });
    await expect(resolvePlace('https://maps.app.goo.gl/abc', missing)).rejects.toBeInstanceOf(PlaceResolutionError);
  });

  it('rejects empty or malformed DNS answers', async () => {
    for (const records of [[], [{ address: 'not-an-ip', family: 4 }], [{ address: '8.8.8.8', family: 6 }]]) {
      const transport = mockTransport([longUrl], records);
      await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
      expect(transport.resolvedAddresses).toEqual([]);
    }
  });

  it('revalidates DNS before each redirect and blocks a rebound address', async () => {
    const transport = mockTransport(['/second', longUrl]);
    transport.lookupImpl
      .mockImplementationOnce((_host, _options, callback) => callback(null, [{ address: '8.8.8.8', family: 4 }]))
      .mockImplementationOnce((_host, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]));
    await expect(resolvePlace('https://maps.app.goo.gl/abc', transport)).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(transport.resolvedAddresses).toEqual([[{ address: '8.8.8.8', family: 4 }]]);
    expect(transport.lookupImpl).toHaveBeenCalledTimes(2);
  });

  it('rejects a private DNS answer in the real HTTPS lookup callback', async () => {
    const lookupImpl = vi.fn((_host, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]));
    await expect(resolvePlace('https://maps.app.goo.gl/abc', { lookupImpl, requestImpl: httpsRequest }))
      .rejects.toBeInstanceOf(PlaceResolutionError);
    expect(lookupImpl).toHaveBeenCalledTimes(1);
  });

  it('times out a DNS lookup that never completes', async () => {
    const lookupImpl = vi.fn();
    await expect(resolvePlace('https://maps.app.goo.gl/abc', { lookupImpl, requestImpl: httpsRequest }))
      .rejects.toBeInstanceOf(PlaceResolutionError);
    expect(lookupImpl).toHaveBeenCalledTimes(1);
  }, 8_000);
});
