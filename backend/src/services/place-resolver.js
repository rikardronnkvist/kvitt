import { domainToASCII } from 'node:url';

const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const coordinatesPattern = new RegExp(`^\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*$`, 'u');
const placeCoordinatesPattern = new RegExp(`!3d(${NUMBER})!4d(${NUMBER})(?=[!/?#&]|$)`, 'u');
const mapCoordinatesPattern = new RegExp(`@(${NUMBER}),(${NUMBER})(?=[,/?#&!]|$)`, 'u');

export class PlaceResolutionError extends Error {}

function coordinates(match) {
  if (!match) throw new PlaceResolutionError();
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new PlaceResolutionError();
  }
  return { lat, lng };
}

function parseUrl(input, base) {
  let url;
  try {
    url = new URL(input, base);
  } catch {
    throw new PlaceResolutionError();
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new PlaceResolutionError();
  return url;
}

function canonicalHostname(hostname) {
  const ascii = domainToASCII(hostname).toLowerCase().replace(/\.+$/u, '');
  if (!ascii) throw new PlaceResolutionError();
  return ascii;
}

function isAllowedShortHost(hostname) {
  const host = canonicalHostname(hostname);
  return host === 'maps.app.goo.gl' || host === 'goo.gl';
}

function isShortUrl(url) {
  if (!isAllowedShortHost(url.hostname)) return false;
  const host = canonicalHostname(url.hostname);
  return host === 'maps.app.goo.gl' || (host === 'goo.gl' && /^\/maps(?:\/|$)/u.test(url.pathname));
}

function isGoogleMapsUrl(url) {
  return /^(?:www\.)?google\.(?:[a-z]{2,3}|(?:co|com)\.[a-z]{2})$/u.test(url.hostname)
    && /^\/maps(?:\/|$)/u.test(url.pathname);
}

function parseMapsUrl(url) {
  if (!isGoogleMapsUrl(url)) throw new PlaceResolutionError();
  const input = url.href;
  const result = coordinates(input.match(placeCoordinatesPattern) ?? input.match(mapCoordinatesPattern));
  const name = url.pathname.match(/\/place\/([^/]+)/u)?.[1];
  if (name) {
    try {
      result.name = decodeURIComponent(name.replace(/\+/gu, ' '));
    } catch {
      throw new PlaceResolutionError();
    }
  }
  return { ...result, url: input };
}

export async function resolvePlace(input) {
  if (typeof input !== 'string' || input.length > 8192) throw new PlaceResolutionError();
  const trimmed = input.trim();
  const direct = trimmed.match(coordinatesPattern);
  if (direct) return coordinates(direct);

  let url = parseUrl(trimmed);
  if (!isShortUrl(url)) return parseMapsUrl(url);

  const signal = AbortSignal.timeout(5000);
  for (let hop = 0; hop < 3; hop += 1) {
    if (!isShortUrl(url)) throw new PlaceResolutionError();
    let response;
    try {
      response = await fetch(url, { redirect: 'manual', signal });
    } catch (error) {
      throw new PlaceResolutionError('Short link request failed', { cause: error });
    }
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400 || !location) throw new PlaceResolutionError();
    url = parseUrl(location, url);
    if (isGoogleMapsUrl(url)) return parseMapsUrl(url);
    if (!isShortUrl(url)) throw new PlaceResolutionError();
  }
  throw new PlaceResolutionError();
}
