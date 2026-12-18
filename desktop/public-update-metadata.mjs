import { sign, verify } from 'node:crypto';
import releaseVersionTools from '../release-version.cjs';
import { compareVersions, expectedInstallerName, MAX_CHANGELOG_BYTES, MAX_INSTALLER_BYTES, UpdaterError } from './updater.mjs';
import { decodeCanonicalBase64, exactFields, PUBLIC_UPDATE_POLICY, validatePublicFeedConfig } from './public-update-config.mjs';

export { PUBLIC_UPDATE_POLICY };
export const MAX_PUBLIC_ENVELOPE_BYTES = 128 * 1024;
export const PUBLIC_METADATA_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const SIGNATURE_BYTES = 4627;
const ENVELOPE_FIELDS = ['payload', 'signature'];
const ENVELOPE_TEXT = /^\s*\{\s*"(payload|signature)"\s*:\s*"[A-Za-z0-9+/=]+"\s*,\s*"(payload|signature)"\s*:\s*"[A-Za-z0-9+/=]+"\s*\}\s*$/u;
const PAYLOAD_FIELDS = [
  'schemaVersion', 'product', 'channel', 'target', 'sourceId', 'version',
  'fileName', 'size', 'sha384', 'publishedAt', 'expiresAt', 'changelog',
];
const fatalUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalidMetadata() {
  return new UpdaterError('INVALID_RELEASE', 'The public update metadata could not be verified.');
}

export function isCanonicalPublicVersion(version) {
  if (typeof version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$/.test(version)) return false;
  const parts = version.split('.');
  if (!parts.every(part => String(Number(part)) === part)) return false;
  const base = parts.slice(0, 3).join('.');
  try {
    return releaseVersionTools.releaseVersion({ version: base, draftboundBuildRevision: Number(parts[3] ?? 0) }) === version;
  } catch {
    return false;
  }
}

function canonicalPayload(value, config, now) {
  if (!exactFields(value, PAYLOAD_FIELDS) || !Number.isSafeInteger(now) || now < 0 ||
      Object.entries(PUBLIC_UPDATE_POLICY).some(([field, expected]) => value[field] !== expected) ||
      value.sourceId !== config.id || !isCanonicalPublicVersion(value.version) ||
      value.fileName !== expectedInstallerName(value.version) || !Number.isSafeInteger(value.size) ||
      value.size < 64 || value.size > MAX_INSTALLER_BYTES ||
      typeof value.sha384 !== 'string' || value.sha384.length !== 96 || !/^[0-9a-f]{96}$/.test(value.sha384) ||
      !Number.isSafeInteger(value.publishedAt) || value.publishedAt < 0 || value.publishedAt > now + CLOCK_SKEW_MS ||
      !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now ||
      value.expiresAt <= value.publishedAt || value.expiresAt - value.publishedAt > PUBLIC_METADATA_LIFETIME_MS ||
      typeof value.changelog !== 'string' || Buffer.byteLength(value.changelog, 'utf8') > MAX_CHANGELOG_BYTES ||
      !value.changelog.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value.changelog)) {
    throw invalidMetadata();
  }
  return Object.fromEntries(PAYLOAD_FIELDS.map(field => [field, value[field]]));
}

function checkedEnvelope(value) {
  if (!exactFields(value, ENVELOPE_FIELDS) || typeof value.payload !== 'string' ||
      typeof value.signature !== 'string' || value.payload.length + value.signature.length > MAX_PUBLIC_ENVELOPE_BYTES) {
    throw invalidMetadata();
  }
  const envelope = { payload: value.payload, signature: value.signature };
  if (Buffer.byteLength(JSON.stringify(envelope)) > MAX_PUBLIC_ENVELOPE_BYTES) throw invalidMetadata();
  return envelope;
}

export function parsePublicUpdateEnvelope(bytes) {
  if (bytes.byteLength > MAX_PUBLIC_ENVELOPE_BYTES) throw invalidMetadata();
  try {
    const text = fatalUtf8.decode(bytes);
    const fields = ENVELOPE_TEXT.exec(text);
    if (!fields || fields[1] === fields[2]) throw invalidMetadata();
    const envelope = checkedEnvelope(JSON.parse(text));
    return envelope;
  } catch {
    throw invalidMetadata();
  }
}

export function verifyPublicUpdateEnvelope(value, configuration, now = Date.now()) {
  const config = validatePublicFeedConfig(configuration);
  if (!config.configured) throw new UpdaterError(config.code, config.message);
  try {
    const envelope = checkedEnvelope(value);
    const payloadBytes = decodeCanonicalBase64(envelope.payload);
    const signatureBytes = decodeCanonicalBase64(envelope.signature);
    if (signatureBytes.length !== SIGNATURE_BYTES || !verify(null, payloadBytes, config.publicKey, signatureBytes)) {
      throw invalidMetadata();
    }
    const payload = canonicalPayload(JSON.parse(fatalUtf8.decode(payloadBytes)), config, now);
    if (!Buffer.from(JSON.stringify(payload)).equals(payloadBytes)) throw invalidMetadata();
    return Object.freeze(payload);
  } catch {
    throw invalidMetadata();
  }
}

/** Sign with the packaged publisher and run the resulting envelope through the application verifier. */
export function signPublicUpdateEnvelope(value, privateKey, configuration, now = Date.now()) {
  const config = validatePublicFeedConfig(configuration);
  if (!config.configured) throw new UpdaterError(config.code, config.message);
  const payload = canonicalPayload(value, config, now);
  if (privateKey?.type !== 'private' || privateKey.asymmetricKeyType !== 'ml-dsa-87') throw invalidMetadata();
  const bytes = Buffer.from(JSON.stringify(payload));
  const envelope = {
    payload: bytes.toString('base64'),
    signature: sign(null, bytes, privateKey).toString('base64'),
  };
  verifyPublicUpdateEnvelope(envelope, config, now);
  return envelope;
}

export function publicUpdateFromEnvelope(envelope, config, currentVersion, now = Date.now()) {
  const payload = verifyPublicUpdateEnvelope(envelope, config, now);
  const versionOrder = compareVersions(payload.version, currentVersion);
  return {
    status: versionOrder > 0 ? 'available' : 'current',
    currentVersion,
    latestVersion: payload.version,
    fileName: payload.fileName,
    assetSize: payload.size,
    sha384: payload.sha384,
    changelog: payload.changelog,
    envelope: Object.freeze({ payload: envelope.payload, signature: envelope.signature }),
  };
}
