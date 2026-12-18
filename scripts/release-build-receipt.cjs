'use strict';
// Build-run receipt recorder for the Draftbound Windows build (app-builder-lib 26.15.3).
// Evidence is measured DURING the build: the NSIS payload archive is streamed and its embedded
// resources\app.asar extracted through the builder's own 7za before electron-builder deletes the
// payload in AppPackageHelper.finishBuild. A complete receipt is written only after the whole build
// succeeded and every relation was re-checked. It is build-pipeline evidence, not a signature and
// not an independent extraction from the finished EXE files.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const yaml = require('js-yaml');
const { releaseVersion, windowsBuildVersion } = require('../release-version.cjs');

const RECEIPT_SCHEMA_VERSION = 2;
const RECEIPT_KIND = 'draftbound.build-run-receipt';
const STATE_KIND = 'draftbound.build-run-state';
const APP_ASAR_MEMBER = 'resources\\app.asar';
const EXPECTED_TARGETS = Object.freeze([Object.freeze({ target: 'nsis', arch: 'x64' }), Object.freeze({ target: 'portable', arch: 'x64' })]);
const ARCH_DEFINES = Object.freeze({ APP_64: 'x64', APP_ARM64: 'arm64', APP_32: 'ia32' });
const BUILD_ID_PATTERN = /^\d{8}T\d{6}Z-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOURCE_FILES = Object.freeze({
  packageJsonSha256: 'package.json',
  builderConfigSha256: 'electron-builder.yml',
  buildWrapperSha256: 'scripts/build-windows.cjs',
  receiptRecorderSha256: 'scripts/release-build-receipt.cjs',
});
const OBSERVERS = Symbol.for('draftbound.buildReceiptObservers');
// app-builder-lib 26.15.3 resolves these direct tool paths from process.env and bypasses pinned bundles.
// Cache roots and download mirrors remain under electron-builder's checksum-validated policy.
const BUILDER_TOOL_OVERRIDE_ENV = Object.freeze([
  'ELECTRON_BUILDER_7ZIP_PATH',
  'ELECTRON_BUILDER_NSIS_DIR',
  'ELECTRON_BUILDER_NSIS_RESOURCES_DIR',
  'ELECTRON_BUILDER_WINDOWS_KITS_PATH',
  'ELECTRON_BUILDER_RCEDIT_PATH',
  'ELECTRON_BUILDER_ICONS_TOOLSET_DIR',
  'ELECTRON_BUILDER_OSSL_SIGNCODE_PATH',
  'SIGNTOOL_PATH',
  'ELECTRON_BUILDER_WINE_TOOLSET_DIR',
]);

function createBuildId(now = new Date(), uuid = crypto.randomUUID()) {
  return `${now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-${uuid}`;
}

/** Streaming digest; never buffers the whole file. */
async function hashFile(file, algorithms = ['sha256']) {
  const hashes = algorithms.map(name => crypto.createHash(name));
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) { bytes += chunk.length; for (const hash of hashes) hash.update(chunk); }
  return Object.fromEntries([['bytes', bytes], ...algorithms.map((name, index) => [name, hashes[index].digest('hex')])]);
}

/** Strict decode of the builder's Base64 SHA-512 (exactly 64 bytes, canonical encoding). */
function decodeBuilderSha512(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(value)) throw new Error('RECEIPT_BUILDER_SHA512_INVALID');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== value) throw new Error('RECEIPT_BUILDER_SHA512_INVALID');
  return bytes.toString('hex');
}

/**
 * Run 7za without a shell. stdout goes to onStdout; stderr is captured (bounded). Non-zero exit,
 * stderr output, spawn/pipe errors, an onStdout exception or the timeout reject.
 * Failure handling is bounded: only this own child (retained handle) is asked to stop with
 * child.kill(); its exit is then awaited for at most settleMs. Every rejection carries
 * childExit = 'observed' | 'unknown' | 'not-started' so a possibly still running child is never
 * reported as terminated. Listeners and timers are removed exactly once; late events are ignored.
 */
function runSevenZip({ file, prefixArgs = [], env, args, timeoutMs = 120_000, settleMs = 5_000, onStdout, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(file, [...prefixArgs, ...args], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env ?? process.env });
    } catch (error) {
      reject(Object.assign(new Error(`RECEIPT_7ZIP_SPAWN_FAILED: ${error.message}`), { code: 'RECEIPT_7ZIP_SPAWN_FAILED', childExit: 'not-started', pid: null }));
      return;
    }
    let settled = false, failed = false, failure = null, stderr = '', exit = null, killResult = null, timer = null, settleTimer = null;
    const ignore = () => {};
    const coded = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });
    function settle(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(settleTimer);
      child.removeListener('close', onClose);
      child.removeListener('error', onError);
      child.stdout?.removeListener('data', onData);
      child.stdout?.removeListener('error', onStreamError);
      child.stderr?.removeListener('data', onStderr);
      child.stderr?.removeListener('error', onStreamError);
      // Late events from our own child must neither throw nor change the result.
      child.on('error', ignore);
      child.stdout?.on('error', ignore);
      child.stderr?.on('error', ignore);
      if (error) reject(Object.assign(error, { pid: child.pid ?? null, childExit: exit?.state ?? 'unknown', killResult,
        ...(exit?.state === 'observed' ? { exitCode: exit.code, exitSignal: exit.signal } : {}) }));
      else resolve(value);
    }
    function fail(error) {
      if (settled || failed) return;
      failed = true;
      if (error instanceof Error) failure = error;
      else {
        let detail;
        try { detail = String(error); } catch { detail = '<unprintable thrown value>'; }
        failure = Object.assign(new Error(`RECEIPT_7ZIP_CALLBACK_FAILED: ${detail}`), { code: 'RECEIPT_7ZIP_CALLBACK_FAILED', thrownValue: error });
      }
      clearTimeout(timer);
      try { killResult = child.kill(); } catch (killError) { killResult = `threw: ${killError.message}`; }
      settleTimer = setTimeout(() => settle(failure), settleMs);
    }
    function onData(chunk) {
      if (failed) return;
      try { onStdout(chunk); } catch (error) { fail(error); }
    }
    function onStderr(chunk) { if (stderr.length < 65_536) stderr += chunk.toString('utf8'); }
    function onStreamError(error) { fail(coded(`RECEIPT_7ZIP_PIPE_FAILED: ${error.message}`, 'RECEIPT_7ZIP_PIPE_FAILED')); }
    function onError(error) {
      if (child.pid == null) { exit = { state: 'not-started' }; settle(coded(`RECEIPT_7ZIP_SPAWN_FAILED: ${error.message}`, 'RECEIPT_7ZIP_SPAWN_FAILED')); return; }
      fail(coded(`RECEIPT_7ZIP_PROCESS_ERROR: ${error.message}`, 'RECEIPT_7ZIP_PROCESS_ERROR'));
    }
    function onClose(code, signal) {
      exit = { state: 'observed', code, signal };
      if (failed) return settle(failure);
      if (code !== 0) return settle(coded(`RECEIPT_7ZIP_EXIT_${code ?? signal}`, 'RECEIPT_7ZIP_EXIT', { stderr: stderr.slice(0, 2000) }));
      if (stderr.trim()) return settle(coded('RECEIPT_7ZIP_STDERR', 'RECEIPT_7ZIP_STDERR', { stderr: stderr.slice(0, 2000) }));
      settle(null, { pid: child.pid, childExit: 'observed', exitCode: code });
    }
    child.on('close', onClose);
    child.on('error', onError);
    child.stdout.on('data', onData);
    child.stdout.on('error', onStreamError);
    child.stderr.on('data', onStderr);
    child.stderr.on('error', onStreamError);
    timer = setTimeout(() => fail(coded('RECEIPT_7ZIP_TIMEOUT', 'RECEIPT_7ZIP_TIMEOUT')), timeoutMs);
  });
}

/** Parse `7za l -slt -ba` output into entries (Path/Size/Folder). */
function parseSevenZipListing(text) {
  const entries = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z ]+?) = (.*)$/);
    if (!match) { if (!line.trim()) current = null; continue; }
    if (match[1] === 'Path') { current = { path: match[2] }; entries.push(current); }
    else if (current) current[match[1].toLowerCase()] = match[2];
  }
  return entries;
}

/**
 * Measure the payload archive and the one embedded resources\app.asar member.
 * Fails on: missing/duplicate/folder member, empty stream, size mismatch, exit code, stderr, timeout.
 */
async function measurePayloadArchive({ payloadPath, sevenZip, timeoutMs, settleMs }) {
  const archive = await hashFile(payloadPath, ['sha256', 'sha512']);
  if (archive.bytes <= 0) throw new Error('RECEIPT_PAYLOAD_EMPTY');
  let listing = '';
  await runSevenZip({ ...sevenZip, timeoutMs, settleMs, args: ['l', '-slt', '-ba', '-r-', '-sccUTF-8', payloadPath, APP_ASAR_MEMBER],
    onStdout: chunk => { listing += chunk.toString('utf8'); if (listing.length > 1_000_000) throw new Error('RECEIPT_7ZIP_LISTING_TOO_LARGE'); } });
  const matches = parseSevenZipListing(listing).filter(entry => entry.path.replaceAll('/', '\\') === APP_ASAR_MEMBER);
  const others = parseSevenZipListing(listing).filter(entry => entry.path.replaceAll('/', '\\') !== APP_ASAR_MEMBER);
  if (matches.length !== 1 || others.length !== 0) throw Object.assign(new Error('RECEIPT_PAYLOAD_MEMBER_NOT_UNIQUE'), { matches: matches.length, others: others.length });
  const listedSize = Number(matches[0].size);
  if (matches[0].folder === '+' || !Number.isSafeInteger(listedSize) || listedSize <= 0) throw new Error('RECEIPT_PAYLOAD_MEMBER_INVALID');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  await runSevenZip({ ...sevenZip, timeoutMs, settleMs, args: ['e', '-so', '-r-', '-y', '-bso0', '-bsp0', payloadPath, APP_ASAR_MEMBER],
    onStdout: chunk => { bytes += chunk.length; hash.update(chunk); } });
  if (bytes === 0) throw new Error('RECEIPT_PAYLOAD_MEMBER_EMPTY_STREAM');
  if (bytes !== listedSize) throw Object.assign(new Error('RECEIPT_PAYLOAD_MEMBER_SIZE_MISMATCH'), { listedSize, bytes });
  return { bytes: archive.bytes, sha256: archive.sha256, sha512: archive.sha512, appAsar: { member: APP_ASAR_MEMBER, bytes, sha256: hash.digest('hex') } };
}

/** Canonical path for equality: absolute, links resolved where the path exists, case-folded on Windows. */
function canonicalPath(value) {
  if (typeof value !== 'string' || !value) return null;
  let resolved = path.resolve(value);
  try { resolved = fs.realpathSync.native(resolved); } catch { /* not existing yet: compare the resolved form */ }
  resolved = resolved.replace(/[\\/]+$/, '') || resolved;
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function samePath(a, b) {
  const left = canonicalPath(a), right = canonicalPath(b);
  return left !== null && left === right;
}

function assertNoBuilderToolPathOverrides(env = process.env, source = 'process environment') {
  const names = BUILDER_TOOL_OVERRIDE_ENV.filter(name => typeof env?.[name] === 'string' && env[name].trim() !== '');
  if (names.length) {
    throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${source} selects unpinned builder tool overrides: ${names.join(', ')}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' });
  }
}

/** Require one literal installer version define for each version derived from package metadata. */
function assertInstallerVersionAlignment(sourceText, { releaseVersion: expectedReleaseVersion, windowsBuildVersion: expectedWindowsBuildVersion } = {}) {
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: desktop/installer-version.nsh ${reason}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' }); };
  if (typeof sourceText !== 'string') reject('is unavailable');
  const expectedVersions = { DB_RELEASE_VERSION: expectedReleaseVersion, DB_WINDOWS_BUILD_VERSION: expectedWindowsBuildVersion };
  const definitions = new Map(Object.keys(expectedVersions).map(name => [name, []]));
  for (const line of sourceText.split(/\r?\n/)) {
    const match = line.match(/^\s*!define(?:\s+(\/\S+))?\s+(DB_RELEASE_VERSION|DB_WINDOWS_BUILD_VERSION)\b(?:\s+(.*?))?\s*$/i);
    if (match) {
      if (match[1]) reject(`${match[2]} must use one plain quoted numeric version literal`);
      definitions.get(match[2].toUpperCase()).push(match[3] ?? '');
    }
  }
  const literalPattern = /^"((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?)"$/;
  const actualVersions = {};
  for (const [name, expected] of Object.entries(expectedVersions)) {
    const values = definitions.get(name);
    if (values.length !== 1) reject(`${name} must be defined exactly once (found ${values.length})`);
    const literal = values[0].match(literalPattern);
    if (!literal) reject(`${name} must use one quoted numeric version literal`);
    if (typeof expected !== 'string' || literal[1] !== expected) reject(`${name} is ${literal[1]}, expected ${expected}`);
    actualVersions[name] = literal[1];
  }
  return { releaseVersion: actualVersions.DB_RELEASE_VERSION, windowsBuildVersion: actualVersions.DB_WINDOWS_BUILD_VERSION };
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertSafeBuilderConfig(config, { projectRoot, version }) {
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${reason}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' }); };
  if (!isPlainObject(config)) reject('electron-builder configuration must be a YAML mapping');
  for (const key of ['extends', 'prepackaged', 'electronDist']) {
    if (Object.prototype.hasOwnProperty.call(config, key)) reject(`electron-builder configuration ${key} is not supported`);
  }

  const directories = config.directories == null ? {} : config.directories;
  if (!isPlainObject(directories)) reject('electron-builder directories must be a mapping');
  if (Object.prototype.hasOwnProperty.call(directories, 'app')) reject('electron-builder directories.app is not supported');
  const output = directories.output;
  if (output !== `release/${version}`) reject(`directories.output must be release/${version}`);
  const buildResources = directories.buildResources == null ? 'build' : directories.buildResources;
  if (typeof buildResources !== 'string' || buildResources.trim() === '') reject('directories.buildResources must resolve to a repository directory');
  const buildResourcesDirectory = path.resolve(projectRoot, buildResources);
  const relativeResources = path.relative(path.resolve(projectRoot), buildResourcesDirectory);
  if (relativeResources === '..' || relativeResources.startsWith(`..${path.sep}`) || path.isAbsolute(relativeResources)) {
    reject('directories.buildResources must stay inside the repository');
  }

  const toolsets = config.toolsets == null ? {} : config.toolsets;
  if (!isPlainObject(toolsets)) reject('electron-builder toolsets must be a mapping');
  if (Object.keys(toolsets).length > 0) reject('custom builder toolsets are not supported');

  for (const section of ['nsis', 'portable', 'nsisWeb', 'win']) {
    const options = config[section];
    if (options == null) continue;
    if (!isPlainObject(options)) reject(`electron-builder ${section} options must be a mapping`);
    for (const key of ['script', 'customNsisBinary', 'customNsisResources']) {
      if (Object.prototype.hasOwnProperty.call(options, key)) reject(`electron-builder ${section}.${key} is not supported`);
    }
  }
  const nsis = config.nsis;
  if (nsis?.include !== undefined && nsis.include !== 'desktop/installer.nsh') reject('electron-builder nsis.include must remain desktop/installer.nsh');
  return { output, buildResourcesDirectory };
}

async function assertNoAutodiscoveredInstaller(buildResourcesDirectory, { lstat = fsp.lstat } = {}) {
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${reason}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' }); };
  if (typeof buildResourcesDirectory !== 'string' || !path.isAbsolute(buildResourcesDirectory)) reject('effective buildResources directory is unavailable');
  const candidate = path.join(buildResourcesDirectory, 'installer.nsi');
  try {
    await lstat(candidate);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    reject(`cannot verify ${path.relative(buildResourcesDirectory, candidate)} in buildResources (${error?.code ?? 'unknown I/O error'})`);
  }
  reject('buildResources contains an auto-discovered installer.nsi');
}

async function verifyAfterPackBuildInputs(context, inputs) {
  const platformPackager = context?.packager;
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${reason}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' }); };
  if (platformPackager === null || (typeof platformPackager !== 'object' && typeof platformPackager !== 'function')) {
    reject('effective PlatformPackager is unavailable');
  }
  let effectiveConfig;
  try { effectiveConfig = platformPackager.config; }
  catch (error) { reject(`cannot read effective packager.config (${error?.code ?? 'unknown'})`); }
  if (effectiveConfig === undefined) reject('effective packager.config is unavailable');
  let effective;
  try { effective = assertSafeBuilderConfig(effectiveConfig, { projectRoot: inputs.projectRoot, version: inputs.version }); }
  catch (error) {
    if (error?.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED') throw error;
    reject(`cannot validate effective packager.config (${error?.code ?? 'unknown'})`);
  }
  if (!samePath(effective.buildResourcesDirectory, inputs.buildResourcesDirectory)) {
    reject('effective packager.config buildResources differs from preflight');
  }
  let actualResources;
  try {
    const info = platformPackager.info;
    actualResources = info?.buildResourcesDir;
  } catch (error) {
    reject(`cannot read platformPackager.info.buildResourcesDir (${error?.code ?? 'unknown'})`);
  }
  if (typeof actualResources !== 'string' || !path.isAbsolute(actualResources)) reject('platformPackager buildResourcesDir is unavailable');
  if (!samePath(actualResources, inputs.buildResourcesDirectory)) reject('platformPackager buildResourcesDir differs from preflight');
  await assertNoAutodiscoveredInstaller(actualResources);
}

const ALLOWED_BUILD_KEYS = new Set(['_', '$0', 'win', 'w', 'windows', 'x64', 'projectDir', 'project', 'config', 'c']);
const ALLOWED_WIN_TARGETS = ['nsis', 'portable'];

/**
 * The receipt wrapper builds exactly one input: this repository with its electron-builder.yml,
 * Windows nsis + portable for x64. Everything else (other projectDir, alternative or inline/dot
 * config, prepackaged, publish, other platforms/archs/targets, unknown options) is rejected before
 * any packager, lock or file is created. Returns the sanitized options with the pinned inputs.
 */
function validateBuildArguments(raw, { projectRoot }) {
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_ARGUMENTS_UNSUPPORTED: ${reason}`), { code: 'RECEIPT_BUILD_ARGUMENTS_UNSUPPORTED' }); };
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) reject('options must be an object');
  const configPath = path.join(projectRoot, 'electron-builder.yml');
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (!ALLOWED_BUILD_KEYS.has(key)) reject(`option ${key} is not supported by the receipt build`);
  }
  if (raw._ !== undefined && !(Array.isArray(raw._) && (raw._.length === 0 || (raw._.length === 1 && raw._[0] === 'build')))) reject('unexpected positional arguments');
  const winValues = ['win', 'w', 'windows'].filter(key => raw[key] !== undefined).map(key => raw[key]);
  if (!winValues.length) reject('--win nsis portable is required');
  for (const value of winValues) {
    if (!Array.isArray(value) || value.length !== 2 || value.some(item => typeof item !== 'string') || [...value].sort().join(',') !== ALLOWED_WIN_TARGETS.join(',')) {
      reject('--win must be exactly nsis portable (no other target, no :arch suffix)');
    }
  }
  if (raw.x64 !== true) reject('--x64 is required');
  for (const key of ['projectDir', 'project']) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'string' || !samePath(raw[key], projectRoot))) reject(`${key} must be this repository`);
  }
  for (const key of ['config', 'c']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'string') reject('inline or dot-notation configuration overrides are not supported');
    if (!samePath(raw[key], configPath)) reject(`${key} must be this repository's electron-builder.yml`);
  }
  return { _: [], win: [...ALLOWED_WIN_TARGETS], x64: true, projectDir: projectRoot, config: configPath };
}

/**
 * Read-only preflight of the pinned inputs: version, no package.json "build" field or presets that
 * add an implicit `extends`, no two-package layout, and an electron-builder.yml without extends,
 * directories.app or prepackaged settings whose output is release/<version>.
 */
async function verifyBuildInputs({ projectRoot }) {
  const reject = reason => { throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${reason}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' }); };
  const packageJson = JSON.parse(await fsp.readFile(path.join(projectRoot, 'package.json'), 'utf8'));
  let version;
  let buildVersion;
  try { version = releaseVersion(packageJson); buildVersion = windowsBuildVersion(packageJson); }
  catch (error) { reject(`package.json release metadata invalid (${error?.message ?? 'invalid version'})`); }
  let installerVersionText;
  try { installerVersionText = await fsp.readFile(path.join(projectRoot, 'desktop', 'installer-version.nsh'), 'utf8'); }
  catch (error) { reject(`desktop/installer-version.nsh is unavailable (${error?.code ?? 'read error'})`); }
  assertInstallerVersionAlignment(installerVersionText, { releaseVersion: version, windowsBuildVersion: buildVersion });
  if ('build' in packageJson) reject('package.json "build" configuration is not supported');
  const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
  if ('react-scripts' in dependencies || 'electron-webpack' in dependencies) reject('dependency presets would add an implicit extends');
  for (const dir of ['app', 'www']) {
    if (await fsp.stat(path.join(projectRoot, dir, 'package.json')).then(() => true, () => false)) reject(`two-package layout (${dir}/package.json) is not supported`);
  }
  const configPath = path.join(projectRoot, 'electron-builder.yml');
  const configText = await fsp.readFile(configPath, 'utf8');
  let config;
  try { config = yaml.load(configText); }
  catch (error) { reject(`electron-builder.yml could not be parsed (${error?.name ?? 'YAML error'})`); }
  const validated = assertSafeBuilderConfig(config, { projectRoot, version });
  await assertNoAutodiscoveredInstaller(validated.buildResourcesDirectory);
  return { version, packageVersion: packageJson.version, packageRevision: packageJson.draftboundBuildRevision ?? 0,
    configPath, outputDirectory: path.join(projectRoot, 'release', version), projectRoot: path.resolve(projectRoot), buildResourcesDirectory: validated.buildResourcesDirectory };
}

/**
 * Cross-process build reservation: an exclusively created directory with an owner token. Taken
 * before any builder step mutates output; released only by the owner whose token still matches.
 * A foreign or orphaned lock is never removed automatically (diagnostic conflict instead).
 */
async function acquireBuildLock({ lockPath, buildId, now = () => new Date() }) {
  await fsp.mkdir(path.dirname(lockPath), { recursive: true });
  try {
    await fsp.mkdir(lockPath);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const holder = await fsp.readFile(path.join(lockPath, 'owner.json'), 'utf8').catch(() => null);
    throw Object.assign(new Error(`RECEIPT_BUILD_LOCKED: another receipt build holds ${lockPath}`), { code: 'RECEIPT_BUILD_LOCKED', lockPath, holder });
  }
  const token = crypto.randomUUID();
  const ownerFile = path.join(lockPath, 'owner.json');
  try {
    await fsp.writeFile(ownerFile, JSON.stringify({ token, buildId, pid: process.pid, acquiredAt: now().toISOString() }), { flag: 'wx' });
  } catch (error) {
    await fsp.rmdir(lockPath).catch(() => {});
    throw error;
  }
  let released = false;
  return {
    lockPath, token,
    async release() {
      if (released) return true;
      let owner = null;
      try { owner = JSON.parse(await fsp.readFile(ownerFile, 'utf8')); } catch { owner = null; }
      if (owner?.token !== token) return false;
      await fsp.rm(ownerFile);
      await fsp.rmdir(lockPath);
      released = true;
      return true;
    },
  };
}

function unquoteOutFile(value) {
  if (typeof value !== 'string' || !/^"[^"]+"$/.test(value)) throw new Error('RECEIPT_OUTFILE_UNSUPPORTED');
  return value.slice(1, -1);
}

class BuildReceiptRecorder {
  constructor({ projectRoot, version, receiptDir, packager, archName, sevenZipResolver, appBuilderLibVersion, argv = [],
    now = () => new Date(), buildId = createBuildId(now()), timeoutMs = 600_000, settleMs = 5_000, expectedTargets = EXPECTED_TARGETS,
    expectedOutDir = path.join(projectRoot, 'release', version) }) {
    if (!BUILD_ID_PATTERN.test(buildId)) throw new Error('RECEIPT_BUILD_ID_INVALID');
    Object.assign(this, { projectRoot, version, receiptDir, packager, archName, sevenZipResolver, appBuilderLibVersion, argv, now, buildId, timeoutMs, settleMs, expectedTargets, expectedOutDir });
    this.state = 'new';
    this.errors = [];
    this.afterPacks = new Map();
    this.payloads = [];
    this.payloadByInfo = new Map();
    this.consumptions = [];
    this.compilations = [];
    this.helperCompilations = 0;
    this.artifacts = [];
    this.ignoredArtifacts = [];
    this.pending = new Set();
  }

  file(kind) {
    return path.join(this.receiptDir, kind === 'receipt' ? `draftbound-build-receipt-${this.buildId}.json` : `draftbound-build-${this.buildId}.${kind}.json`);
  }

  async sourcePins() {
    const pins = {};
    for (const [key, relative] of Object.entries(SOURCE_FILES)) pins[key] = (await hashFile(path.join(this.projectRoot, ...relative.split('/')))).sha256;
    return pins;
  }

  record(error, context) {
    this.errors.push({ context, code: error?.code ?? null, message: String(error?.message ?? error) });
  }

  track(promise) {
    this.pending.add(promise);
    return promise.finally(() => this.pending.delete(promise));
  }

  owns(target) {
    return this.state === 'running' && target != null && target.packager != null && target.packager.info === this.packager;
  }

  async start() {
    if (this.state !== 'new') throw new Error('RECEIPT_ALREADY_STARTED');
    this.startedAt = this.now().toISOString();
    this.source = await this.sourcePins();
    await fsp.mkdir(this.receiptDir, { recursive: true });
    await fsp.writeFile(this.file('running'), `${JSON.stringify({ schemaVersion: RECEIPT_SCHEMA_VERSION, kind: STATE_KIND, state: 'running',
      buildId: this.buildId, version: this.version, startedAt: this.startedAt, source: this.source, argv: this.argv }, null, 2)}\n`, { flag: 'wx' });
    this.state = 'running';
  }

  /**
   * The packed project, app directory and output must be exactly the pinned repository and its
   * release/<version> directory. A violation aborts the build here, before any payload or NSIS step.
   */
  assertBuildBinding(context) {
    const info = context.packager.info;
    const problems = [];
    if (!samePath(info.projectDir, this.projectRoot)) problems.push('packager projectDir is not the pinned repository');
    if (info.appDir != null && !samePath(info.appDir, this.projectRoot)) problems.push('packager appDir differs from the repository (two-package layout or directories.app)');
    if (!samePath(context.outDir, this.expectedOutDir)) problems.push('packager output directory is not release/<version>');
    if (!samePath(path.dirname(context.appOutDir ?? ''), this.expectedOutDir)) problems.push('win-unpacked is not inside release/<version>');
    if (problems.length) throw Object.assign(new Error(`RECEIPT_BUILD_INPUT_NOT_PINNED: ${problems.join('; ')}`), { code: 'RECEIPT_BUILD_INPUT_NOT_PINNED' });
  }

  observeAfterPack(context) {
    if (this.state !== 'running' || context?.packager?.info !== this.packager) return undefined;
    try { this.assertBuildBinding(context); } catch (error) { this.record(error, 'afterPack'); return Promise.reject(error); }
    return this.track((async () => {
      try {
        const arch = this.archName(context.arch);
        if (this.afterPacks.has(arch)) throw new Error(`RECEIPT_DUPLICATE_AFTERPACK_${arch}`);
        const asarPath = path.join(context.appOutDir, 'resources', 'app.asar');
        this.afterPacks.set(arch, { arch, appOutDir: context.appOutDir, outDir: context.outDir, asarPath, ...(await hashFile(asarPath)) });
      } catch (error) { this.record(error, 'afterPack'); }
    })());
  }

  async observePayload(target, arch, fileInfo) {
    try {
      const archName = this.archName(arch);
      if (!fileInfo || typeof fileInfo.path !== 'string') throw new Error('RECEIPT_FILEINFO_UNSUPPORTED');
      if (this.payloadByInfo.has(fileInfo) || this.payloads.some(item => item.path === fileInfo.path)) throw new Error('RECEIPT_PAYLOAD_BUILT_TWICE');
      const builderSha512 = decodeBuilderSha512(fileInfo.sha512);
      const sevenZip = await this.sevenZipResolver();
      if (!samePath(path.dirname(fileInfo.path), this.expectedOutDir)) throw new Error('RECEIPT_PAYLOAD_OUTSIDE_OUTPUT');
      const measured = await measurePayloadArchive({ payloadPath: fileInfo.path, sevenZip, timeoutMs: this.timeoutMs, settleMs: this.settleMs });
      if (measured.sha512 !== builderSha512) throw new Error('RECEIPT_BUILDER_SHA512_MISMATCH');
      const payload = { id: `${archName}-${this.payloads.length + 1}`, arch: archName, path: fileInfo.path, builderSha512Base64: fileInfo.sha512, builtBy: target.name, ...measured };
      this.payloads.push(payload);
      this.payloadByInfo.set(fileInfo, payload);
    } catch (error) { this.record(error, `payload:${target?.name}`); }
  }

  observePackArch(target, arch, result) {
    try {
      const payload = this.payloadByInfo.get(result?.fileInfo);
      if (!payload) throw new Error('RECEIPT_CONSUMED_PAYLOAD_UNMEASURED');
      const archName = this.archName(arch);
      if (this.consumptions.some(item => item.target === target.name && item.arch === archName)) throw new Error('RECEIPT_DUPLICATE_CONSUMPTION');
      this.consumptions.push({ target: target.name, arch: archName, payloadId: payload.id });
    } catch (error) { this.record(error, `packArch:${target?.name}`); }
  }

  observeMakensisStart(target, defines, commands) {
    try {
      if (!defines || typeof defines !== 'object' || !commands || typeof commands !== 'object') throw new Error('RECEIPT_MAKENSIS_UNSUPPORTED');
      const helper = Object.prototype.hasOwnProperty.call(defines, 'BUILD_UNINSTALLER');
      const refs = Object.entries(ARCH_DEFINES).filter(([key]) => defines[key] != null)
        .map(([key, arch]) => ({ arch, path: String(defines[key]), sha512: String(defines[`${key}_HASH`] ?? '').toLowerCase() }));
      return { target: target.name, helper, outFile: unquoteOutFile(commands.OutFile), refs };
    } catch (error) { this.record(error, `makensis:${target?.name}`); return null; }
  }

  /**
   * Re-measure the payload right before and right after a final makensis compilation. NSIS reads
   * APP_64 only during that compilation, so this is the awaitable edge where a replaced, missing or
   * re-hashed payload is caught; the payload still exists then (finishBuild deletes it later).
   */
  async verifyPayloadAtCompilation(token, phase) {
    try {
      if (!token || token.helper) throw new Error('RECEIPT_COMPILATION_TOKEN_INVALID');
      if (token.refs.length !== 1) throw new Error(`RECEIPT_COMPILATION_EMBEDS_${token.refs.length}_PAYLOADS`);
      const [ref] = token.refs;
      const payload = this.payloads.find(item => item.path === ref.path);
      if (!payload) throw new Error('RECEIPT_COMPILED_PAYLOAD_UNMEASURED');
      if (ref.sha512 !== payload.sha512) throw new Error('RECEIPT_APP64_HASH_DIFFERS_FROM_MEASURED_PAYLOAD');
      const current = await hashFile(ref.path, ['sha512']);
      if (current.sha512 !== payload.sha512 || current.bytes !== payload.bytes) throw new Error(`RECEIPT_PAYLOAD_CHANGED_${phase.toUpperCase()}_COMPILATION`);
      token[phase === 'before' ? 'payloadCheckedBefore' : 'payloadCheckedAfter'] = payload.id;
    } catch (error) {
      if (!error.code) error.code = 'RECEIPT_PAYLOAD_COMPILATION_CHECK_FAILED';
      this.record(error, `compilation-${phase}:${token?.target}`);
      throw error;
    }
  }

  observeMakensisDone(token) {
    if (!token) return;
    if (token.helper) { this.helperCompilations++; return; }
    if (this.compilations.some(item => item.target === token.target)) { this.record(new Error('RECEIPT_DUPLICATE_FINAL_COMPILATION'), `makensis:${token.target}`); return; }
    this.compilations.push(token);
  }

  observeArtifact(event) {
    if (this.state !== 'running' || event?.packager?.info !== this.packager) return undefined;
    return this.track((async () => {
      try {
        const targetName = event.target?.name;
        const compilation = this.compilations.find(item => item.target === targetName && item.outFile === event.file);
        if (!compilation || !/\.exe$/i.test(event.file ?? '')) { this.ignoredArtifacts.push({ target: targetName ?? null, file: event.file ? path.basename(event.file) : null }); return; }
        if (this.artifacts.some(item => item.target === targetName)) throw new Error('RECEIPT_DUPLICATE_ARTIFACT_EVENT');
        this.artifacts.push({ target: targetName, arch: event.arch == null ? null : this.archName(event.arch), path: event.file, ...(await hashFile(event.file)) });
      } catch (error) { this.record(error, `artifact:${event?.target?.name}`); }
    })());
  }

  /** Validate every relation, re-measure, then publish the complete receipt exclusively. */
  async complete({ cancelled = false } = {}) {
    if (this.state !== 'running') throw new Error('RECEIPT_NOT_RUNNING');
    await Promise.all([...this.pending]);
    const problems = this.errors.map(item => `${item.context}: ${item.message}`);
    if (cancelled) problems.push('build was cancelled');
    const outDirs = new Set();
    const receiptArtifacts = [], receiptCompilations = [];
    for (const expected of this.expectedTargets) {
      const label = `${expected.target}/${expected.arch}`;
      const artifact = this.artifacts.find(item => item.target === expected.target);
      const compilation = this.compilations.find(item => item.target === expected.target);
      const consumption = this.consumptions.find(item => item.target === expected.target && item.arch === expected.arch);
      if (!artifact || !compilation || !consumption) { problems.push(`${label}: missing ${[!artifact && 'artifact event', !compilation && 'final compilation', !consumption && 'payload consumption'].filter(Boolean).join(', ')}`); continue; }
      const payload = this.payloads.find(item => item.id === consumption.payloadId);
      const refs = compilation.refs;
      if (artifact.arch !== expected.arch) problems.push(`${label}: artifact arch ${artifact.arch}`);
      if (refs.length !== 1 || refs[0].arch !== expected.arch) problems.push(`${label}: compilation embeds ${refs.map(ref => ref.arch).join(',') || 'no'} payload`);
      else if (!payload || refs[0].path !== payload.path || refs[0].sha512 !== payload.sha512) problems.push(`${label}: compiled payload path/hash differs from the consumed, measured payload`);
      if (payload && payload.arch !== expected.arch) problems.push(`${label}: payload arch ${payload.arch}`);
      if (!payload || compilation.payloadCheckedBefore !== payload.id || compilation.payloadCheckedAfter !== payload.id) problems.push(`${label}: payload not re-measured before and after its compilation`);
      outDirs.add(path.dirname(artifact.path));
      try {
        const now = await hashFile(artifact.path);
        if (now.sha256 !== artifact.sha256 || now.bytes !== artifact.bytes) problems.push(`${label}: artifact changed after its completion event`);
      } catch (error) { problems.push(`${label}: artifact unreadable at completion (${error.code ?? error.message})`); }
      receiptArtifacts.push({ target: expected.target, arch: expected.arch, file: path.basename(artifact.path), bytes: artifact.bytes, sha256: artifact.sha256, payloadId: consumption.payloadId });
      receiptCompilations.push({ target: expected.target, arch: expected.arch, file: path.basename(compilation.outFile), payloadId: consumption.payloadId, app64Sha512: refs[0]?.sha512 ?? null, payloadFile: refs[0] ? path.basename(refs[0].path) : null,
        ...(compilation.guard ? { guard: compilation.guard } : {}) });
    }
    for (const item of this.artifacts) if (!this.expectedTargets.some(expected => expected.target === item.target)) problems.push(`unexpected artifact target ${item.target}`);
    for (const item of this.consumptions) if (!this.expectedTargets.some(expected => expected.target === item.target && expected.arch === item.arch)) problems.push(`unexpected consumption ${item.target}/${item.arch}`);
    if (this.compilations.length !== this.expectedTargets.length) problems.push(`final compilations ${this.compilations.length} != ${this.expectedTargets.length}`);
    if (outDirs.size > 1) problems.push('artifacts were written to different directories');
    const afterPack = this.afterPacks.get('x64');
    if (!afterPack || this.afterPacks.size !== 1) problems.push(`afterPack observations: ${[...this.afterPacks.keys()].join(',') || 'none'}`);
    const usedPayloads = this.payloads.filter(item => this.consumptions.some(use => use.payloadId === item.id));
    for (const payload of usedPayloads) if (!afterPack || payload.appAsar.sha256 !== afterPack.sha256 || payload.appAsar.bytes !== afterPack.bytes) problems.push(`payload ${payload.id}: embedded app.asar differs from the afterPack app.asar`);
    let finalAsar = null;
    if (afterPack) {
      try { finalAsar = await hashFile(afterPack.asarPath); if (finalAsar.sha256 !== afterPack.sha256) problems.push('win-unpacked app.asar changed after afterPack'); }
      catch (error) { problems.push(`win-unpacked app.asar unreadable (${error.code ?? error.message})`); }
    }
    const [outDir] = outDirs;
    if (afterPack && outDir && path.resolve(afterPack.outDir ?? '') !== path.resolve(outDir)) problems.push('artifact directory differs from the packager output directory');
    try {
      const sourceNow = await this.sourcePins();
      for (const key of Object.keys(SOURCE_FILES)) if (sourceNow[key] !== this.source[key]) problems.push(`source changed during build: ${SOURCE_FILES[key]}`);
    } catch (error) { problems.push(`source pins unreadable (${error.code ?? error.message})`); }
    if (problems.length) {
      this.state = 'invalid';
      throw Object.assign(new Error(`RECEIPT_INCOMPLETE: ${problems.length} problem(s)`), { code: 'RECEIPT_INCOMPLETE', problems });
    }
    const completedAt = this.now().toISOString();
    const receipt = {
      schemaVersion: RECEIPT_SCHEMA_VERSION, kind: RECEIPT_KIND, state: 'complete', buildId: this.buildId, version: this.version,
      startedAt: this.startedAt, completedAt,
      builder: { appBuilderLib: this.appBuilderLibVersion, argv: this.argv, helperCompilations: this.helperCompilations, ignoredArtifacts: this.ignoredArtifacts },
      source: this.source,
      outputDirectory: path.relative(this.projectRoot, outDir).split(path.sep).join('/'),
      afterPack: [{ arch: 'x64', appAsarSha256: afterPack.sha256, appAsarBytes: afterPack.bytes }],
      payloads: usedPayloads.map(item => ({ id: item.id, arch: item.arch, file: path.basename(item.path), bytes: item.bytes, sha256: item.sha256, sha512: item.sha512,
        builderSha512Base64: item.builderSha512Base64, appAsar: item.appAsar })),
      consumptions: this.consumptions.map(item => ({ ...item })),
      compilations: receiptCompilations,
      artifacts: receiptArtifacts,
      finalCheck: { winUnpackedAppAsarSha256: finalAsar.sha256, winUnpackedAppAsarBytes: finalAsar.bytes, artifactsRecheckedAt: completedAt },
    };
    const target = this.file('receipt');
    await fsp.writeFile(target, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    this.state = 'complete';
    return { receiptPath: target, buildId: this.buildId };
  }

  /** Diagnostic record for a failed, cancelled or invalid run. Never a complete receipt. */
  async fail(error) {
    if (this.state === 'complete' || this.state === 'failed') return null;
    await Promise.allSettled([...this.pending]);
    this.state = 'failed';
    const target = this.file('failed');
    await fsp.writeFile(target, `${JSON.stringify({ schemaVersion: RECEIPT_SCHEMA_VERSION, kind: STATE_KIND, state: 'failed', buildId: this.buildId, version: this.version,
      startedAt: this.startedAt ?? null, failedAt: this.now().toISOString(), error: String(error?.message ?? error), problems: error?.problems ?? [],
      observations: { errors: this.errors, payloads: this.payloads.length, consumptions: this.consumptions, compilations: this.compilations.map(item => ({ target: item.target, file: path.basename(item.outFile) })),
        artifacts: this.artifacts.map(item => ({ target: item.target, file: path.basename(item.path) })), ignoredArtifacts: this.ignoredArtifacts } }, null, 2)}\n`, { flag: 'wx' });
    return target;
  }
}

/**
 * Wrap the three app-builder-lib methods once per process. Calls keep `this`, all arguments and the
 * return value; observation happens only for targets owned by the active recorder.
 */
function installBuilderObservers({ NsisTarget, AppPackageHelper, getRecorder, adaptNsis }) {
  const nsis = NsisTarget?.prototype, helper = AppPackageHelper?.prototype;
  if (!nsis || !helper || typeof nsis.buildAppPackage !== 'function' || typeof nsis.executeMakensis !== 'function' || typeof helper.packArch !== 'function') {
    throw new Error('RECEIPT_UNSUPPORTED_BUILDER_SHAPE');
  }
  if (nsis[OBSERVERS] || helper[OBSERVERS]) throw new Error('RECEIPT_OBSERVERS_ALREADY_INSTALLED');
  const original = { buildAppPackage: nsis.buildAppPackage, executeMakensis: nsis.executeMakensis, packArch: helper.packArch };
  const wrapped = {
    async buildAppPackage(appOutDir, arch, ...rest) {
      const fileInfo = await original.buildAppPackage.call(this, appOutDir, arch, ...rest);
      const recorder = getRecorder(this);
      if (recorder) await recorder.observePayload(this, arch, fileInfo);
      return fileInfo;
    },
    async executeMakensis(defines, commands, ...rest) {
      const recorder = getRecorder(this);
      const token = recorder ? recorder.observeMakensisStart(this, defines, commands) : null;
      if (recorder && !token) throw new Error('RECEIPT_MAKENSIS_UNOBSERVABLE');
      const final = Boolean(token && !token.helper);
      if (final) await recorder.verifyPayloadAtCompilation(token, 'before');
      const result = token?.target === 'nsis'
        ? await (adaptNsis ?? require('./installer/adapter.cjs').adaptNsis)({
            recorder, token, defines, script: rest[0],
            invoke: (guarded, script) => original.executeMakensis.call(this, guarded, commands, script, ...rest.slice(1)),
          })
        : await original.executeMakensis.call(this, defines, commands, ...rest);
      if (final) await recorder.verifyPayloadAtCompilation(token, 'after');
      if (recorder) recorder.observeMakensisDone(token);
      return result;
    },
    async packArch(arch, target, ...rest) {
      const result = await original.packArch.call(this, arch, target, ...rest);
      const recorder = getRecorder(target);
      if (recorder) recorder.observePackArch(target, arch, result);
      return result;
    },
  };
  nsis.buildAppPackage = wrapped.buildAppPackage;
  nsis.executeMakensis = wrapped.executeMakensis;
  helper.packArch = wrapped.packArch;
  nsis[OBSERVERS] = true;
  helper[OBSERVERS] = true;
  let removed = false;
  return function uninstall() {
    if (removed) return;
    removed = true;
    if (nsis.buildAppPackage === wrapped.buildAppPackage) nsis.buildAppPackage = original.buildAppPackage;
    if (nsis.executeMakensis === wrapped.executeMakensis) nsis.executeMakensis = original.executeMakensis;
    if (helper.packArch === wrapped.packArch) helper.packArch = original.packArch;
    delete nsis[OBSERVERS];
    delete helper[OBSERVERS];
  };
}

module.exports = {
  RECEIPT_SCHEMA_VERSION, RECEIPT_KIND, STATE_KIND, APP_ASAR_MEMBER, EXPECTED_TARGETS, BUILD_ID_PATTERN, SOURCE_FILES, OBSERVERS,
  createBuildId, hashFile, decodeBuilderSha512, runSevenZip, parseSevenZipListing, measurePayloadArchive, BuildReceiptRecorder, installBuilderObservers,
  canonicalPath, samePath, validateBuildArguments, verifyBuildInputs, assertNoBuilderToolPathOverrides, assertInstallerVersionAlignment,
  assertSafeBuilderConfig, assertNoAutodiscoveredInstaller, verifyAfterPackBuildInputs, acquireBuildLock,
};
