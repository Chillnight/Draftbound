import { createHash, createPublicKey } from 'node:crypto';
import { isIP } from 'node:net';
import path from 'node:path';
import { lstat, readFile } from 'node:fs/promises';

export const PUBLIC_UPDATE_POLICY = Object.freeze({
  schemaVersion: 1,
  product: 'local.draftbound.novel',
  channel: 'stable',
  target: 'win32-x64',
});

export const GITHUB_RELEASE_BASE = 'https://github.com/Chillnight/Draftbound/releases/download/';
const publicConfigurations = new WeakSet();
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/;

export function exactFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

export function decodeCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new TypeError('Invalid base64 encoding.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new TypeError('Noncanonical base64 encoding.');
  return bytes;
}

function isCanonicalBaseURL(value) {
  if (value.length > 2048) return false;
  const match = /^https:\/\/([^/]+)(\/(?:[^/]+\/)*)$/u.exec(value);
  if (!match) return false;
  const [, host, directory] = match;
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || labels.at(-1) === 'localhost' ||
      isIP(host) || !labels.every(label => DNS_LABEL.test(label))) return false;
  const segments = directory.slice(1, -1).split('/');
  if (directory !== '/' && !segments.every(segment => PATH_SEGMENT.test(segment) && segment !== '.' && segment !== '..')) return false;
  const parsed = new URL(value);
  return parsed.href === value && parsed.hostname === host && parsed.pathname === directory && !parsed.port;
}

function configuration(values) {
  const result = Object.freeze({ kind: 'public', ...values });
  publicConfigurations.add(result);
  return result;
}

function notConfigured(githubAdvisory = false) {
  return configuration({ configured: false, githubAdvisory, code: 'FEED_NOT_CONFIGURED', message: 'Public updates are not configured in this build.' });
}

function invalidConfiguration() {
  return configuration({ configured: false, code: 'INVALID_FEED_CONFIG', message: 'The packaged public update settings are invalid.' });
}

export function createPublicFeedConfig(value) {
  if (!exactFields(value, ['feedBaseURL', 'publisherSpki'])) return invalidConfiguration();
  const { feedBaseURL, publisherSpki } = value;
  if (typeof feedBaseURL !== 'string' || typeof publisherSpki !== 'string') return invalidConfiguration();
  if (feedBaseURL === '' && publisherSpki === '') return notConfigured(true);
  try {
    if (!isCanonicalBaseURL(feedBaseURL) || publisherSpki.length > 4096) return invalidConfiguration();
    const der = decodeCanonicalBase64(publisherSpki);
    const publicKey = createPublicKey({ key: der, type: 'spki', format: 'der' });
    if (publicKey.asymmetricKeyType !== 'ml-dsa-87' || !publicKey.export({ type: 'spki', format: 'der' }).equals(der)) {
      return invalidConfiguration();
    }
    const { schemaVersion, product, channel, target } = PUBLIC_UPDATE_POLICY;
    const id = createHash('sha384').update(JSON.stringify([schemaVersion, product, channel, target, feedBaseURL, publisherSpki])).digest('hex');
    return configuration({ configured: true, githubAssets: feedBaseURL === GITHUB_RELEASE_BASE, feedBaseURL, publisherSpki, publicKey, id });
  } catch {
    return invalidConfiguration();
  }
}

/** Reuse only results constructed from local packaged settings or trusted composition. */
export function validatePublicFeedConfig(value) {
  return publicConfigurations.has(value) ? value : invalidConfiguration();
}

/** The publisher and the installed application must interpret the exact same bytes. */
export function parsePublicFeedConfig(bytes) {
  try {
    if (bytes.byteLength > 8192) return invalidConfiguration();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Both fields have canonical ASCII values. Reject duplicates before JSON.parse collapses keys.
    const pair = /^\s*\{\s*"(feedBaseURL|publisherSpki)"\s*:\s*"[^"\\]*"\s*,\s*"(feedBaseURL|publisherSpki)"\s*:\s*"[^"\\]*"\s*\}\s*$/u.exec(text);
    if (!pair || pair[1] === pair[2]) return invalidConfiguration();
    return createPublicFeedConfig(JSON.parse(text));
  } catch {
    return invalidConfiguration();
  }
}

/** Load the packaged settings only. No user-data directory or fallback provider is accepted. */
export async function loadPublicFeedConfig({ sourceRoot } = {}) {
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot)) return invalidConfiguration();
  try {
    const location = path.join(sourceRoot, 'desktop', 'public-feed.json');
    const info = await lstat(location);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8192) return invalidConfiguration();
    const bytes = await readFile(location);
    if (bytes.length !== info.size) return invalidConfiguration();
    return parsePublicFeedConfig(bytes);
  } catch (error) {
    return error.code === 'ENOENT' ? notConfigured() : invalidConfiguration();
  }
}
