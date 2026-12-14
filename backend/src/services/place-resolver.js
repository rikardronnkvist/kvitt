import { domainToASCII } from 'node:url';
import { lookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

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

function isPublicAddress(record) {
  if (!record || typeof record !== 'object') return false;
  const { address, family } = record;
  if (typeof address !== 'string' || address.includes('%') || isIP(address) !== family) return false;
  const parsed = ipaddr.parse(address);
  return parsed.range() === 'unicast'
    && (family === 4 || parsed.match(ipaddr.parse('2000::'), 3));
}

function safeLookup(expectedHostname, lookupImpl) {
  return (hostname, options, callback) => {
    if (hostname !== expectedHostname) {
      callback(new Error('Unexpected DNS hostname'));
      return;
    }
    lookupImpl(expectedHostname, { all: true, verbatim: true }, (error, records) => {
      if (error) return callback(error);
      if (!Array.isArray(records) || records.length === 0 || !records.every(isPublicAddress)) {
        return callback(new Error('DNS returned a non-public address'));
      }
      const family = typeof options === 'number' ? options : options?.family;
      const candidates = records.filter((record) => !family || record.family === family);
      if (candidates.length === 0) return callback(new Error('DNS returned no address for requested family'));
      if (options?.all) return callback(null, candidates);
      return callback(null, candidates[0].address, candidates[0].family);
    });
  };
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

function requestShortUrl(url, signal, lookupImpl, requestImpl) {
  const hostname = canonicalHostname(url.hostname) === 'maps.app.goo.gl' ? 'maps.app.goo.gl' : 'goo.gl';
  return new Promise((resolve, reject) => {
    const request = requestImpl({
      protocol: 'https:',
      hostname,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      servername: hostname,
      lookup: safeLookup(hostname, lookupImpl),
      agent: false,
      signal,
    }, (response) => {
      const result = { status: response.statusCode, location: response.headers.location };
      response.destroy();
      resolve(result);
    });
    request.once('error', reject);
    request.end();
  });
}

export async function resolvePlace(input, { lookupImpl = lookup, requestImpl = httpsRequest } = {}) {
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
      response = await requestShortUrl(url, signal, lookupImpl, requestImpl);
    } catch (error) {
      throw new PlaceResolutionError('Short link request failed', { cause: error });
    }
    const { location } = response;
    if (!Number.isInteger(response.status) || response.status < 300 || response.status >= 400 || typeof location !== 'string' || !location) {
      throw new PlaceResolutionError();
    }
    url = parseUrl(location, url);
    if (isGoogleMapsUrl(url)) return parseMapsUrl(url);
    if (!isShortUrl(url)) throw new PlaceResolutionError();
  }
  throw new PlaceResolutionError();
}
