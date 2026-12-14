import { domainToASCII } from 'node:url';
import { lookup } from 'node:dns/promises';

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

function parseIpv4(address) {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => {
    if (!/^\d+$/u.test(part)) return NaN;
    return Number(part);
  });
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isPrivateOrSpecialIpv4(address) {
  const octets = parseIpv4(address);
  if (!octets) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrSpecialIpv6(address) {
  const normalized = address.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:')) return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('ff')) return true;
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/u);
  if (mapped) return isPrivateOrSpecialIpv4(mapped[1]);
  return false;
}

function isPublicIp(address) {
  if (address.includes(':')) return !isPrivateOrSpecialIpv6(address);
  return !isPrivateOrSpecialIpv4(address);
}

async function assertPublicResolvableHostname(hostname) {
  let records;
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new PlaceResolutionError('Host resolution failed', { cause: error });
  }
  if (!Array.isArray(records) || records.length === 0) throw new PlaceResolutionError();
  if (!records.every((record) => isPublicIp(record.address))) throw new PlaceResolutionError();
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
    await assertPublicResolvableHostname(url.hostname);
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
