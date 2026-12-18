// Pure evaluation of an explicitly selected build-run receipt (schema 2). Reads nothing, writes
// nothing, starts nothing. What a PASS means: build-pipeline evidence that the measured payload was
// used by the measured target compilations of that build run. It is not a digital signature and
// not an independent extraction from the finished Setup/Portable EXE files.
import { Buffer } from 'node:buffer';

export const RECEIPT_SCHEMA_VERSION = 2;
export const RECEIPT_KIND = 'draftbound.build-run-receipt';
export const APP_ASAR_MEMBER = 'resources\\app.asar';
export const BUILD_ID_PATTERN = /^\d{8}T\d{6}Z-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const RECEIPT_SOURCE_KEYS = Object.freeze(['packageJsonSha256', 'builderConfigSha256', 'buildWrapperSha256', 'receiptRecorderSha256']);
export const RECEIPT_CATEGORIES = Object.freeze(['schema', 'source', 'outputDirectory', 'asarChain', 'payloadBinding', 'artifacts']);
const TOP_LEVEL_KEYS = ['schemaVersion', 'kind', 'state', 'buildId', 'version', 'startedAt', 'completedAt', 'builder', 'source', 'outputDirectory',
  'afterPack', 'payloads', 'consumptions', 'compilations', 'artifacts', 'finalCheck'];

export const receiptFileName = buildId => `draftbound-build-receipt-${buildId}.json`;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isHex = (value, length) => typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`).test(value);
const isPositiveInt = value => Number.isSafeInteger(value) && value > 0;
const isIso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && !Number.isNaN(Date.parse(value));
const isBaseName = value => typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\\/:\0]/.test(value) && value !== '.' && value !== '..';

/** Strict decode of electron-builder's Base64 SHA-512; returns lowercase hex or null. */
export function decodeBuilderSha512(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === 64 && bytes.toString('base64') === value ? bytes.toString('hex') : null;
}

/**
 * @param receipt   parsed receipt object, or null when nothing was explicitly selected
 * @param expected  { buildId, fileName, version, outputDirectory, targets: [{ target, arch, file }] }
 * @param measured  { packageJsonSha256, builderConfigSha256, buildWrapperSha256, receiptRecorderSha256,
 *                    outputDirectory, appAsarSha256, appAsarBytes, artifacts: { [file]: { sha256, bytes } } }
 */
export function evaluateBuildRunReceipt({ receipt, expected, measured }) {
  const categories = Object.fromEntries(RECEIPT_CATEGORIES.map(name => [name, []]));
  if (receipt == null) {
    return { status: 'not_run', reason: 'No build-run receipt explicitly selected; artifactAssociation is NOT_VERIFIED.', categories: null };
  }
  const fail = (category, message) => categories[category].push(message);
  const done = () => {
    const status = Object.values(categories).some(list => list.length) ? 'failed' : 'passed';
    return { status, buildId: typeof receipt?.buildId === 'string' ? receipt.buildId : null, categories,
      basis: 'Build-pipeline evidence that the measured payload was used by the measured target compilations; not a signature and not an independent extraction from the EXE files.' };
  };

  // --- schema, identity and state ---------------------------------------------------------------
  if (!isObject(receipt)) { fail('schema', 'receipt is not an object'); return done(); }
  const keys = Object.keys(receipt);
  const missingKeys = TOP_LEVEL_KEYS.filter(key => !keys.includes(key)), unknownKeys = keys.filter(key => !TOP_LEVEL_KEYS.includes(key));
  if (missingKeys.length || unknownKeys.length) fail('schema', `unknown receipt shape (missing: ${missingKeys.join(',') || '-'}; unknown: ${unknownKeys.join(',') || '-'})`);
  if (receipt.schemaVersion !== RECEIPT_SCHEMA_VERSION || receipt.kind !== RECEIPT_KIND) fail('schema', `unsupported schema ${receipt.schemaVersion}/${receipt.kind}`);
  if (receipt.state !== 'complete') fail('schema', `receipt state is ${JSON.stringify(receipt.state)}, not complete`);
  if (!BUILD_ID_PATTERN.test(String(receipt.buildId))) fail('schema', 'receipt buildId has an invalid format');
  if (!expected || !BUILD_ID_PATTERN.test(String(expected.buildId))) fail('schema', 'expected build ID missing or invalid');
  else if (receipt.buildId !== expected.buildId) fail('schema', 'receipt buildId differs from the explicitly expected build ID');
  if (expected?.fileName !== receiptFileName(expected?.buildId)) fail('schema', 'selected receipt file name does not belong to the expected build ID');
  if (receipt.version !== expected?.version) fail('schema', `receipt version ${receipt.version} != ${expected?.version}`);
  if (!isIso(receipt.startedAt) || !isIso(receipt.completedAt) || Date.parse(receipt.startedAt) > Date.parse(receipt.completedAt)) fail('schema', 'start/completion timestamps invalid');
  if (!isObject(receipt.builder) || receipt.builder.appBuilderLib !== '26.15.3') fail('schema', 'builder identity is not app-builder-lib 26.15.3');

  // --- source pins ------------------------------------------------------------------------------
  if (!isObject(receipt.source)) fail('source', 'source pins missing');
  for (const key of RECEIPT_SOURCE_KEYS) {
    const recorded = receipt.source?.[key], current = measured?.[key];
    if (!isHex(recorded, 64)) fail('source', `receipt ${key} is not a SHA-256`);
    else if (!isHex(current, 64)) fail('source', `current ${key} measurement missing`);
    else if (recorded !== current) fail('source', `${key} differs from the current source`);
  }
  if (isObject(receipt.source) && Object.keys(receipt.source).some(key => !RECEIPT_SOURCE_KEYS.includes(key))) fail('source', 'unknown source pin');

  // --- output directory -------------------------------------------------------------------------
  if (typeof receipt.outputDirectory !== 'string' || !receipt.outputDirectory) fail('outputDirectory', 'receipt output directory missing');
  else if (typeof measured?.outputDirectory !== 'string' || receipt.outputDirectory !== measured.outputDirectory) fail('outputDirectory', `receipt output ${receipt.outputDirectory} != verified ${measured?.outputDirectory}`);
  if (typeof expected?.outputDirectory === 'string' && receipt.outputDirectory !== expected.outputDirectory) fail('outputDirectory', `receipt output ${receipt.outputDirectory} != standard ${expected.outputDirectory}`);

  // --- records ----------------------------------------------------------------------------------
  const list = (name, category) => { if (!Array.isArray(receipt[name])) { fail(category, `${name} is not a list`); return []; } return receipt[name]; };
  const afterPack = list('afterPack', 'asarChain'), payloads = list('payloads', 'payloadBinding'), consumptions = list('consumptions', 'payloadBinding');
  const compilations = list('compilations', 'payloadBinding'), artifacts = list('artifacts', 'artifacts');

  const afterPackByArch = new Map();
  for (const item of afterPack) {
    if (!isObject(item) || typeof item.arch !== 'string' || !isHex(item.appAsarSha256, 64) || !isPositiveInt(item.appAsarBytes)) { fail('asarChain', 'afterPack record incomplete'); continue; }
    if (afterPackByArch.has(item.arch)) fail('asarChain', `duplicate afterPack ${item.arch}`);
    afterPackByArch.set(item.arch, item);
  }
  const payloadById = new Map();
  for (const item of payloads) {
    const decoded = decodeBuilderSha512(item?.builderSha512Base64);
    if (!isObject(item) || typeof item.id !== 'string' || !item.id || typeof item.arch !== 'string' || !isBaseName(item.file) || !isPositiveInt(item.bytes)
      || !isHex(item.sha256, 64) || !isHex(item.sha512, 128) || !isObject(item.appAsar) || item.appAsar.member !== APP_ASAR_MEMBER
      || !isPositiveInt(item.appAsar.bytes) || !isHex(item.appAsar.sha256, 64)) { fail('payloadBinding', `payload record ${item?.id ?? '?'} incomplete or invalid`); continue; }
    if (decoded !== item.sha512) fail('payloadBinding', `payload ${item.id}: builder Base64 SHA-512 does not decode to the streamed SHA-512`);
    if (payloadById.has(item.id)) fail('payloadBinding', `duplicate payload id ${item.id}`);
    payloadById.set(item.id, item);
  }
  const pairKey = item => `${item?.target}/${item?.arch}`;
  const unique = (items, category, name, key = pairKey) => {
    const map = new Map();
    for (const item of items) {
      if (!isObject(item) || typeof item.target !== 'string' || typeof item.arch !== 'string' || typeof item.payloadId !== 'string') { fail(category, `${name} record incomplete`); continue; }
      if (map.has(key(item))) fail(category, `duplicate ${name} ${key(item)}`);
      map.set(key(item), item);
    }
    return map;
  };
  const consumptionByPair = unique(consumptions, 'payloadBinding', 'consumption');
  const compilationByPair = unique(compilations, 'payloadBinding', 'compilation');
  const artifactByPair = unique(artifacts, 'artifacts', 'artifact');

  const expectedTargets = Array.isArray(expected?.targets) ? expected.targets : [];
  if (!expectedTargets.length) fail('artifacts', 'expected target set missing');
  const expectedPairs = new Set(expectedTargets.map(pairKey));
  for (const [pair] of artifactByPair) if (!expectedPairs.has(pair)) fail('artifacts', `unexpected artifact ${pair}`);
  for (const [pair] of consumptionByPair) if (!expectedPairs.has(pair)) fail('payloadBinding', `unexpected consumption ${pair}`);
  for (const [pair] of compilationByPair) if (!expectedPairs.has(pair)) fail('payloadBinding', `unexpected compilation ${pair}`);
  const files = artifacts.map(item => item?.file);
  if (new Set(files).size !== files.length) fail('artifacts', 'duplicate artifact file');

  // --- per target: artifact -> compilation -> consumption -> payload -> app.asar chain ----------
  const measuredArtifacts = isObject(measured?.artifacts) ? measured.artifacts : null;
  if (!measuredArtifacts) fail('artifacts', 'current artifact measurements missing');
  const measuredNames = Object.keys(measuredArtifacts ?? {}).sort();
  const expectedNames = expectedTargets.map(item => item.file).sort();
  if (measuredNames.join('\n') !== expectedNames.join('\n')) fail('artifacts', `measured artifact set ${measuredNames.join(',') || '-'} != expected ${expectedNames.join(',')}`);
  const asarHashes = new Set(), asarBytes = new Set();
  for (const target of expectedTargets) {
    const pair = pairKey(target);
    const artifact = artifactByPair.get(pair), compilation = compilationByPair.get(pair), consumption = consumptionByPair.get(pair);
    if (!artifact) { fail('artifacts', `${pair}: artifact missing in receipt`); continue; }
    if (artifact.file !== target.file || !isBaseName(artifact.file)) fail('artifacts', `${pair}: artifact file ${artifact.file} != ${target.file}`);
    if (!isHex(artifact.sha256, 64) || !isPositiveInt(artifact.bytes)) fail('artifacts', `${pair}: artifact hash or size invalid`);
    const current = measuredArtifacts?.[target.file];
    if (!isObject(current) || !isHex(current.sha256, 64) || !isPositiveInt(current.bytes)) fail('artifacts', `${pair}: current artifact measurement missing or invalid`);
    else if (current.sha256 !== artifact.sha256 || current.bytes !== artifact.bytes) fail('artifacts', `${pair}: current artifact differs from the receipt`);
    if (!compilation) { fail('payloadBinding', `${pair}: final compilation missing`); continue; }
    if (!consumption) { fail('payloadBinding', `${pair}: payload consumption missing`); continue; }
    if (compilation.file !== artifact.file) fail('payloadBinding', `${pair}: compiled file differs from artifact`);
    if (artifact.payloadId !== consumption.payloadId || compilation.payloadId !== consumption.payloadId) fail('payloadBinding', `${pair}: artifact, compilation and consumption name different payloads`);
    const payload = payloadById.get(consumption.payloadId);
    if (!payload) { fail('payloadBinding', `${pair}: consumed payload ${consumption.payloadId} unknown`); continue; }
    if (payload.arch !== target.arch) fail('payloadBinding', `${pair}: payload arch ${payload.arch}`);
    if (!isHex(compilation.app64Sha512, 128) || compilation.app64Sha512 !== payload.sha512) fail('payloadBinding', `${pair}: compiled APP_64_HASH differs from the measured payload SHA-512`);
    if (compilation.payloadFile !== payload.file) fail('payloadBinding', `${pair}: compiled APP_64 file differs from the measured payload file`);
    const packed = afterPackByArch.get(target.arch);
    if (!packed) fail('asarChain', `${pair}: afterPack ${target.arch} missing`);
    else if (packed.appAsarSha256 !== payload.appAsar.sha256 || packed.appAsarBytes !== payload.appAsar.bytes) fail('asarChain', `${pair}: payload app.asar differs from afterPack app.asar`);
    asarHashes.add(payload.appAsar.sha256); asarBytes.add(payload.appAsar.bytes);
  }
  const final = receipt.finalCheck;
  if (!isObject(final) || !isHex(final.winUnpackedAppAsarSha256, 64) || !isPositiveInt(final.winUnpackedAppAsarBytes) || !isIso(final.artifactsRecheckedAt)) fail('asarChain', 'finalCheck incomplete');
  else {
    if (asarHashes.size !== 1 || !asarHashes.has(final.winUnpackedAppAsarSha256) || !asarBytes.has(final.winUnpackedAppAsarBytes)) fail('asarChain', 'final win-unpacked app.asar differs from the payload app.asar');
    if (!isHex(measured?.appAsarSha256, 64) || !isPositiveInt(measured?.appAsarBytes)) fail('asarChain', 'current app.asar measurement missing');
    else if (measured.appAsarSha256 !== final.winUnpackedAppAsarSha256 || measured.appAsarBytes !== final.winUnpackedAppAsarBytes) fail('asarChain', 'current verified app.asar differs from the build-run app.asar');
  }
  return done();
}
