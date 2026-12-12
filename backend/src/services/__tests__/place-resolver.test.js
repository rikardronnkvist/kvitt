import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaceResolutionError, resolvePlace } from '../place-resolver.js';

const longUrl = 'https://www.google.com/maps/place/R%C3%A4ksm%C3%B6rg%C3%A5s+%C3%96st/@59.1,18.2,12z/data=!3d59.123456!4d18.654321';

afterEach(() => vi.unstubAllGlobals());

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
    for (const input of ['91, 0', '0, -181', '1, 2 extra', 'https://evil.example/maps/@1,2', 'https://google.com.evil.example/maps/@1,2', 'http://google.com/maps/@1,2', 'https://google.com:444/maps/@1,2', 'https://maps.app.goo.gl.evil.example/abc']) {
      await expect(resolvePlace(input)).rejects.toBeInstanceOf(PlaceResolutionError);
    }
  });

  it('follows a short link manually without requesting the destination', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: longUrl } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await resolvePlace('https://maps.app.goo.gl/abc')).toEqual({
      name: 'Räksmörgås Öst', lat: 59.123456, lng: 18.654321, url: longUrl,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ redirect: 'manual', signal: expect.any(AbortSignal) }));
  });

  it('rejects redirects to non-Google hosts without requesting them', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.example/maps/@1,2' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(resolvePlace('https://goo.gl/maps/abc')).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects insecure redirects and failed or timed-out short-link requests', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://google.com/maps/@1,2' } }))
      .mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(resolvePlace('https://maps.app.goo.gl/abc')).rejects.toBeInstanceOf(PlaceResolutionError);
    await expect(resolvePlace('https://maps.app.goo.gl/abc')).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('allows at most three redirects', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/second' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/third' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: longUrl } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(resolvePlace('https://maps.app.goo.gl/first')).resolves.toMatchObject({ lat: 59.123456 });
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 302, headers: { location: '/next' } }));
    await expect(resolvePlace('https://maps.app.goo.gl/first')).rejects.toBeInstanceOf(PlaceResolutionError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
