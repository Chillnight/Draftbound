// Pure release/package checks shared by verify-release.mjs and verify-language-package.mjs.
// Nothing here builds, launches or installs anything. Canonical package paths always use '/'.
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import releaseVersionModule from '../release-version.cjs';

const { releaseVersion, windowsBuildVersion } = releaseVersionModule;

export const CHECK_STATUS = Object.freeze({ PASSED: 'passed', FAILED: 'failed', NOT_RUN: 'not_run' });

// ---------------------------------------------------------------------------
// Paths

/** Validate a package-relative POSIX path ('a/b.json'); rejects absolute, traversing or ambiguous input. */
export function canonicalPackagePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || value.includes('\0') || value.includes('\\')) throw new Error('RELEASE_UNSAFE_PATH');
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) throw new Error('RELEASE_UNSAFE_PATH');
  const parts = value.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) throw new Error('RELEASE_UNSAFE_PATH');
  return value;
}

/** Normalize an ASAR listing entry ('\\a\\b' on Windows, '/a/b' elsewhere) to '/a/b'. */
export function canonicalArchiveEntry(entry) {
  const posix = String(entry).replaceAll('\\', '/').replace(/^\/+/, '');
  return `/${canonicalPackagePath(posix)}`;
}

/**
 * @electron/asar resolves lookups by splitting on path.sep, so a '/'-joined path misses every
 * nested entry on Windows. Convert a canonical path only at the extractFile boundary.
 */
export function asarLookupPath(canonical, sep = path.sep) {
  return canonicalPackagePath(String(canonical).replace(/^\/(?!\/)/, '')).split('/').join(sep);
}

export function readArchiveFile(asar, archivePath, canonical) {
  return asar.extractFile(archivePath, asarLookupPath(canonical));
}

/** Walk the raw ASAR header so directories, files and links are distinguished. */
export function listArchiveEntries(asar, archivePath) {
  const { header } = asar.getRawHeader(archivePath);
  const files = [], directories = [], links = [];
  const visit = (node, prefix) => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const entry = canonicalArchiveEntry(prefix ? `${prefix}/${name}` : name);
      if ('files' in child) { directories.push(entry); visit(child, entry.slice(1)); }
      else if ('link' in child) links.push(entry);
      else files.push(entry);
    }
  };
  if (!header || typeof header !== 'object' || !('files' in header)) throw new Error('RELEASE_ASAR_HEADER_UNREADABLE');
  visit(header, '');
  return { files: files.sort(), directories: directories.sort(), links: links.sort() };
}

// ---------------------------------------------------------------------------
// Lexicon runtime boundary

export const LEXICON_RUNTIME_FILES = Object.freeze([
  'lexicon/runtime/delta-manifest.json', 'lexicon/runtime/delta-sources.txt', 'lexicon/runtime/delta.json',
  'lexicon/runtime/manifest.json', 'lexicon/runtime/misspellings.json', 'lexicon/runtime/suggestions.json',
  'lexicon/runtime/reviewed-de-AT.dic', 'lexicon/runtime/reviewed-de-CH.dic', 'lexicon/runtime/reviewed-de-DE.dic',
  'lexicon/runtime/spelling-policy-v1/manifest.json', 'lexicon/runtime/spelling-policy-v1/policies.json',
  'lexicon/runtime/spelling-policy-v1/source-notice.txt',
  // Language candidate 2026-10-09: morphology artifact for comma/agreement rules (german-pos-dict 1.2.4, CC BY-SA 4.0).
  'lexicon/runtime/morphology-de/manifest.json', 'lexicon/runtime/morphology-de/NOTICE.txt',
  'lexicon/runtime/morphology-de/german.dict', 'lexicon/runtime/morphology-de/german.info',
  'lexicon/runtime/morphology-de/german_synth.dict', 'lexicon/runtime/morphology-de/german_synth.info',
  // Draftbound Orthos (German spelling, orthos-de-2026.10.6): DAFSA, payload table, frequency classes, meta, manifest and NOTICE.
  'lexicon/runtime/orthos-de/manifest.json', 'lexicon/runtime/orthos-de/NOTICE.txt',
  'lexicon/runtime/orthos-de/orthos-de.dafsa', 'lexicon/runtime/orthos-de/orthos-de.payloads.bin',
  'lexicon/runtime/orthos-de/orthos-de.ranks.bin', 'lexicon/runtime/orthos-de/orthos-de.meta.json',
  'lexicon/runtime/dialect/dialect-words.mjs',
  'lexicon/runtime/historical/historical-1901.mjs', 'lexicon/runtime/historical/historical-1996.mjs',
  'lexicon/runtime/valency/valency-de.mjs',
  'lexicon/runtime/thesaurus/LICENSE-openthesaurus.txt', 'lexicon/runtime/thesaurus/manifest.json',
  'lexicon/runtime/thesaurus/openthesaurus-de.json',
]);
export const LEXICON_SOURCE_FILES = Object.freeze([]);
const LEXICON_DIRECTORIES = new Set(['/lexicon', '/lexicon/runtime', '/lexicon/runtime/spelling-policy-v1', '/lexicon/runtime/morphology-de', '/lexicon/runtime/orthos-de', '/lexicon/runtime/dialect', '/lexicon/runtime/historical', '/lexicon/runtime/valency', '/lexicon/runtime/thesaurus', '/lexicon/sources']);

/** Source lexicon/runtime must hold exactly the reviewed runtime files: no silent additions. */
export function evaluateSourceLexiconRuntime(sourceRuntimeFiles) {
  const actual = new Set(sourceRuntimeFiles);
  const expected = new Set(LEXICON_RUNTIME_FILES);
  const unexpected = [...actual].filter(file => !expected.has(file)).sort();
  const missing = [...expected].filter(file => !actual.has(file)).sort();
  return { passed: unexpected.length === 0 && missing.length === 0, unexpected, missing };
}

/** Seed runtime manifest roles: pinned counts plus size/hash for every listed artifact. */
export function verifyRuntimeSeedBuffers({ manifestBytes, readArtifact }) {
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest?.schemaVersion !== 1 || manifest.lexiconVersion !== '2026.10.1' || manifest.entries !== 8 || manifest.forms !== 17
    || !Array.isArray(manifest.artifacts) || manifest.artifacts.length !== 5) throw new Error('Runtime seed manifest identity mismatch');
  const results = [];
  for (const artifact of manifest.artifacts) {
    const relative = `lexicon/runtime/${canonicalPackagePath(String(artifact?.file))}`;
    if (!LEXICON_RUNTIME_FILES.includes(relative)) throw new Error(`Runtime seed artifact outside reviewed set: ${relative}`);
    const bytes = readArtifact(relative);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (bytes.length !== artifact.bytes || sha256 !== artifact.sha256) throw new Error(`Runtime seed artifact mismatch: ${relative}`);
    results.push(relative);
  }
  return { lexiconVersion: manifest.lexiconVersion, entries: manifest.entries, forms: manifest.forms, artifacts: results };
}

/** Reviewed runtime delta pins. 2026.10.5 (W6 merge, agent X): 1,855 records / 5,429 analyses (77 of 2026.10.4 plus 1,778). */
export function verifyRuntimeDeltaBuffers({ deltaBytes, manifestBytes }) {
  const deltaManifest = JSON.parse(manifestBytes.toString('utf8'));
  const deltaData = JSON.parse(deltaBytes.toString('utf8'));
  const count = Array.isArray(deltaData.records) ? deltaData.records.reduce((total, record) => total + (record.forms?.length ?? 0), 0) : null;
  const passed = deltaBytes.length <= 2_000_000 && deltaManifest.schemaVersion === 1 && deltaData.schemaVersion === 1
    && deltaManifest.runtimeVersion === '2026.10.5' && deltaData.runtimeVersion === deltaManifest.runtimeVersion
    && deltaManifest.file === 'delta.json' && deltaManifest.bytes === deltaBytes.length
    && createHash('sha256').update(deltaBytes).digest('hex') === deltaManifest.sha256
    && deltaData.records?.length === 1855 && deltaManifest.entries === 1855 && count === 5429 && deltaManifest.analyses === 5429
    && deltaData.records.every(record => ['A', 'B'].includes(record.confidence)
      && ['accepted', 'technical', 'regional', 'genre-specific'].includes(record.status)
      && ['noun', 'verb', 'adjective', 'adverb', 'interjection'].includes(record.pos));
  if (!passed) throw new Error('Runtime delta pin mismatch');
  return { runtimeVersion: deltaData.runtimeVersion, bytes: deltaBytes.length, entries: deltaData.records.length, analyses: count };
}

// ---------------------------------------------------------------------------
// ASAR boundary

export const ARCHIVE_ROOT_DIRECTORIES = Object.freeze(['desktop', 'public', 'dictionaries', 'assets', 'storage', 'language-engine', 'LICENSES', 'node_modules', 'lexicon']);
/** Roots whose every packaged file must also be an expected source file (byte parity is checked separately). */
export const SOURCE_VERIFIED_ROOTS = Object.freeze(['desktop', 'public', 'dictionaries', 'assets', 'storage', 'language-engine', 'LICENSES']);

const FORBIDDEN_ENTRY_RULES = Object.freeze([
  ['project-review-instructions-or-findings', /(?:^|\/)(?:CLAUDE_[^/]*_AUFTRAG[^/]*\.md|AUFTRAG-CLAUDE\.md|FORTSETZUNG[^/]*\.md|IMPLEMENTATION\.md|READY_FOR_NATIVE\.md|CHECKS(?:\.[^/]*)?|Eingef(?:ü|ue|u)gter\s*Text\.txt|AUDIT[-_ ]?FINDINGS?[^/]*)$/iu],
  ['runtime-task-text-file', /^\/(?:desktop|public|dictionaries|assets|storage|language-engine|lexicon)\/(?:[^/]+\/)*text\.txt$/iu],
  ['project-qa-or-attachment-directory', /^\/(?!node_modules\/)(?:[^/]+\/)*(?:attachments?|checks?|external-review|qa\d*|test-output|tests?)(?:\/|$)/iu],
  ['raw-or-unvalidated-lexicon-sources', /^\/lexicon\/(?:raw(?:lexicon)?master(?:\/|$)|sources\/(?:raw(?:lexicon)?master|unvalidated(?:[-_]?tables?))(?:\/|$))/iu],
  ['lexicon-development-branch', /^\/lexicon\/(?:generated|candidates?|verified|review|rejected|raw|storage|coverage|development|tests)(?:\/|$)/u],
  ['lexicon-targeted-raw-sources', /^\/lexicon\/sources\/phase23-targeted(?:\/|$)/u],
  ['license-source-archive-or-build-evidence-in-asar', /^\/LICENSES\/(?:source-jars|source-runtime|build-evidence)(?:\/|$)/u],
  ['source-or-pdf-archive-in-asar', /\.(?:pdf|zip|tar|tgz|tar\.gz|tar\.xz|tar\.bz2)$/iu],
  ['source-jar-in-asar', /-sources?\.jar$/iu],
  ['lexicon-master-or-reference', /(?:^|\/)(?:frami-master\.[^/]*|official-rulebook[^/]*\.pdf|provider-page\.(?:html|pdf))$/iu],
  ['database-log-temp-or-document-file', /\.(?:sqlite|sqlite3|sqlite-wal|sqlite-shm|db|jsonl|log|tmp|bak|pdf)$/iu],
  ['qa-or-backup-directory', /^\/(?!node_modules\/)(?:[^/]+\/)*(?:test-output|qa030|qa032|backups)(?:\/|$)/u],
]);

/**
 * Independent package boundary. Proves: allowed roots only, no forbidden data, exact lexicon set,
 * and no file under source-verified roots that is absent from the expected source list.
 * Does NOT prove anything file-by-file inside node_modules (dependencies are resolved by electron-builder).
 */
export function evaluateArchiveBoundaries({ files, directories = [], links = [], rootFiles, expectedSourceFiles }) {
  const allowedRootFiles = new Set(['package.json', 'release-version.cjs', ...rootFiles]);
  const expectedSources = new Set(expectedSourceFiles);
  const allowedLexiconFiles = new Set([...LEXICON_RUNTIME_FILES, ...LEXICON_SOURCE_FILES].map(file => `/${file}`));
  const result = { unexpectedRoots: [], links: [...links], forbidden: [], lexiconUnexpected: [], lexiconMissing: [], notInSource: [], forbiddenDirectories: [] };
  for (const entry of files) {
    const segments = entry.slice(1).split('/');
    if (segments.length === 1 ? !allowedRootFiles.has(segments[0]) : !ARCHIVE_ROOT_DIRECTORIES.includes(segments[0])) result.unexpectedRoots.push(entry);
    for (const [rule, pattern] of FORBIDDEN_ENTRY_RULES) if (pattern.test(entry)) result.forbidden.push({ entry, rule });
    if (segments[0] === 'storage' && !entry.endsWith('.mjs')) result.forbidden.push({ entry, rule: 'non-runtime-storage-file' });
    if (segments[0] === 'lexicon' && !allowedLexiconFiles.has(entry)) result.lexiconUnexpected.push(entry);
    if (segments.length > 1 && SOURCE_VERIFIED_ROOTS.includes(segments[0]) && !expectedSources.has(entry.slice(1))) result.notInSource.push(entry);
  }
  for (const entry of directories) {
    const segments = entry.slice(1).split('/');
    if (!ARCHIVE_ROOT_DIRECTORIES.includes(segments[0])) result.unexpectedRoots.push(entry);
    for (const [rule, pattern] of FORBIDDEN_ENTRY_RULES) if (pattern.test(entry)) result.forbiddenDirectories.push({ entry, rule });
    if (segments[0] === 'lexicon' && !LEXICON_DIRECTORIES.has(entry)) result.lexiconUnexpected.push(entry);
  }
  const packaged = new Set(files);
  result.lexiconMissing = [...allowedLexiconFiles].filter(entry => !packaged.has(entry)).sort();
  const passed = Object.values(result).every(list => list.length === 0);
  return { passed, ...Object.fromEntries(Object.entries(result).map(([key, list]) => [key, list.slice(0, 100)])),
    counts: Object.fromEntries(Object.entries(result).map(([key, list]) => [key, list.length])),
    limitation: 'node_modules content is bounded only by root and forbidden-data rules and by the dependency version check, not file by file.' };
}

// ---------------------------------------------------------------------------
// Builder configuration and version alignment

const unquote = value => value.trim().replace(/^(['"])(.*)\1$/, '$2');

/**
 * Parser for the flat electron-builder.yml shape used by Draftbound. Fail-closed for `files` and
 * `extraResources`: only `  - <pattern>` and exact `  - from: X` / `    to: Y` pairs are accepted.
 * Any other field (filter, arch, transform, ...), other indentation, tabs, incomplete pairs,
 * duplicates or duplicate top-level keys throw instead of being silently dropped.
 */
export function parseBuilderConfig(text) {
  if (typeof text !== 'string') throw new Error('RELEASE_BUILDER_CONFIG_UNREADABLE');
  const result = { buildVersion: null, buildNumber: null, output: null, files: [], extraResources: [], artifactNames: {} };
  const unsupported = (line, reason) => { throw new Error(`RELEASE_BUILDER_CONFIG_UNSUPPORTED: ${reason}: ${String(line).trim()}`); };
  const topLevel = new Set();
  let section = null, pendingFrom = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[ ]+$/, '');
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^[ ]*\t/.test(line)) unsupported(line, 'tab indentation');
    const top = line.match(/^([A-Za-z][\w-]*):(?:\s+(.*))?$/);
    if (top) {
      if (section === 'extraResources' && pendingFrom !== null) unsupported(line, 'extraResources entry without to');
      if (topLevel.has(top[1])) unsupported(line, 'duplicate top-level key');
      topLevel.add(top[1]);
      section = top[1];
      if (section === 'buildVersion') result.buildVersion = unquote(top[2] ?? '');
      if (section === 'buildNumber') result.buildNumber = unquote(top[2] ?? '');
      if ((section === 'files' || section === 'extraResources') && top[2]) unsupported(line, 'inline list');
      continue;
    }
    if (section === 'files') {
      const match = line.match(/^  - (\S.*)$/);
      if (!match) unsupported(line, 'unsupported files entry or indentation');
      result.files.push(unquote(match[1]));
    } else if (section === 'extraResources') {
      const from = line.match(/^  - from: (\S.*)$/), to = line.match(/^    to: (\S.*)$/);
      if (from) { if (pendingFrom !== null) unsupported(line, 'extraResources entry without to'); pendingFrom = unquote(from[1]); }
      else if (to) { if (pendingFrom === null) unsupported(line, 'extraResources to without from'); result.extraResources.push({ from: pendingFrom, to: unquote(to[1]) }); pendingFrom = null; }
      else unsupported(line, 'unsupported extraResources field or indentation');
    } else if (section === 'directories') {
      const match = line.match(/^\s+output:\s*(.+)$/); if (match) result.output = unquote(match[1]);
    } else if (section === 'portable' || section === 'nsis') {
      const match = line.match(/^\s+artifactName:\s*(.+)$/); if (match) result.artifactNames[section] = unquote(match[1]);
    }
  }
  if (pendingFrom !== null) unsupported('extraResources', 'entry without to');
  const seen = new Set();
  for (const [kind, value] of result.extraResources.flatMap(item => [['from', item.from], ['to', item.to]])) {
    if (seen.has(`${kind}:${value}`)) unsupported(`${kind}: ${value}`, 'duplicate extraResources mapping');
    seen.add(`${kind}:${value}`);
  }
  if (new Set(result.files).size !== result.files.length) unsupported('files', 'duplicate files entry');
  if (!result.files.length || !result.buildVersion || !result.output) throw new Error('RELEASE_BUILDER_CONFIG_SCHEMA_UNKNOWN');
  return result;
}

/**
 * Compare package.json version with the standard build configuration and the language manifest.
 * An explicit isolated release directory (DRAFTBOUND_RELEASE_DIR) is reported separately and is
 * not treated as a configuration error.
 */
export function checkReleaseVersionAlignment({ packageVersion, packageRevision, builder, manifestProduct, releaseDirOverride = null, actualReleaseDir }) {
  const problems = [];
  const metadata = { version: packageVersion, draftboundBuildRevision: packageRevision };
  let displayVersion = packageVersion, windowsVersion = null;
  try {
    displayVersion = releaseVersion(metadata);
    windowsVersion = windowsBuildVersion(metadata);
  } catch (error) {
    problems.push(`package release metadata invalid: ${error?.message ?? String(error)}`);
  }
  const revision = packageRevision === undefined ? 0 : packageRevision;
  const defaultReleaseDir = `release/${displayVersion}`;
  const expectedArtifacts = { nsis: `Draftbound-${displayVersion}-Setup.exe`, portable: `Draftbound-${displayVersion}-Windows.exe` };
  if (!builder) problems.push('builder configuration unavailable');
  else {
    if (builder.buildVersion !== windowsVersion) problems.push(`buildVersion ${builder.buildVersion} != ${windowsVersion}`);
    if (builder.buildNumber == null) {
      if (revision !== 0) problems.push(`buildNumber is missing for revision ${revision}`);
    } else if (builder.buildNumber !== String(revision)) {
      problems.push(`buildNumber ${builder.buildNumber} != ${revision}`);
    }
    if (builder.output !== defaultReleaseDir) problems.push(`directories.output ${builder.output} != ${defaultReleaseDir}`);
    for (const [target, expected] of Object.entries(expectedArtifacts)) {
      const raw = builder.artifactNames?.[target];
      const resolved = raw?.replaceAll('${version}', packageVersion);
      const legacyRevisionZeroTemplate = revision === 0 && resolved === expected;
      if (raw !== expected && !legacyRevisionZeroTemplate) problems.push(`${target}.artifactName resolves to ${resolved} != ${expected}`);
    }
  }
  if (!manifestProduct) problems.push('language manifest product unavailable');
  else {
    if (manifestProduct.version !== displayVersion) problems.push(`manifest product.version ${manifestProduct.version} != ${displayVersion}`);
    if (manifestProduct.buildVersion !== windowsVersion) problems.push(`manifest product.buildVersion ${manifestProduct.buildVersion} != ${windowsVersion}`);
  }
  const isolatedOverride = Boolean(releaseDirOverride);
  if (!isolatedOverride && actualReleaseDir !== defaultReleaseDir) problems.push(`verified release directory ${actualReleaseDir} != ${defaultReleaseDir}`);
  return {
    passed: problems.length === 0, problems,
    configured: { packageVersion, packageRevision: revision, releaseVersion: displayVersion, buildVersion: builder?.buildVersion ?? null,
      buildNumber: builder?.buildNumber ?? null, output: builder?.output ?? null, expectedArtifacts },
    run: { defaultReleaseDir, actualReleaseDir, isolatedOverride },
  };
}

// ---------------------------------------------------------------------------
// Files

export async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Bounded PE header inspection: every read is checked against the file size first. */
export async function inspectPeFile(file, { hash = true } = {}) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error('RELEASE_NOT_A_FILE');
  const handle = await fs.open(file, 'r');
  try {
    const dos = Buffer.alloc(64);
    const dosRead = stat.size >= 64 ? (await handle.read(dos, 0, 64, 0)).bytesRead : 0;
    const hasMz = dosRead === 64 && dos[0] === 0x4d && dos[1] === 0x5a;
    const peOffset = hasMz ? dos.readUInt32LE(0x3c) : -1;
    let hasPeSignature = false, machine = null;
    if (peOffset >= 64 && peOffset + 6 <= stat.size) {
      const header = Buffer.alloc(6);
      if ((await handle.read(header, 0, 6, peOffset)).bytesRead === 6) {
        hasPeSignature = header.subarray(0, 4).equals(Buffer.from([0x50, 0x45, 0x00, 0x00]));
        machine = hasPeSignature ? header.readUInt16LE(4) : null;
      }
    }
    return { sizeBytes: stat.size, modifiedMs: stat.mtimeMs, hasMz, peOffset, hasPeSignature, machine, ...(hash ? { sha256: await sha256File(file) } : {}) };
  } finally {
    await handle.close();
  }
}

// ---------------------------------------------------------------------------
// Artifact association: schema-2 build-run receipt, evaluated in release-build-receipt-check.mjs.

export { evaluateBuildRunReceipt, receiptFileName, decodeBuilderSha512 } from './release-build-receipt-check.mjs';

// ---------------------------------------------------------------------------
// Status and reports

/** passed only when every required check is present and passed. */
export function summarizeChecks(checks, requiredIds = []) {
  if (!checks.length) return 'incomplete';
  if (checks.some(check => check.status === CHECK_STATUS.FAILED)) return 'failed';
  const present = new Set(checks.filter(check => check.status === CHECK_STATUS.PASSED).map(check => check.id));
  if (checks.some(check => check.status !== CHECK_STATUS.PASSED) || requiredIds.some(id => !present.has(id))) return 'incomplete';
  return 'passed';
}


async function writeAtomic(file, text) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, text, { flag: 'wx' });
  try { await fs.rename(temporary, file); }
  catch (error) { await fs.rm(temporary, { force: true }); throw error; }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Per-report-base lock: an exclusively created directory. Only the creator removes it; a foreign
 * or orphaned lock is never deleted automatically and yields RELEASE_REPORT_LOCK_CONFLICT.
 */
async function withReportLock(lockPath, owner, action, { timeoutMs = 5000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { await fs.mkdir(lockPath); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) {
        const holder = await fs.readFile(path.join(lockPath, 'owner.json'), 'utf8').catch(() => null);
        throw Object.assign(new Error(`RELEASE_REPORT_LOCK_CONFLICT: ${lockPath}`), { code: 'RELEASE_REPORT_LOCK_CONFLICT', holder });
      }
      await sleep(intervalMs);
    }
  }
  try {
    await fs.writeFile(path.join(lockPath, 'owner.json'), JSON.stringify(owner), { flag: 'wx' });
    return await action();
  } finally {
    await fs.rm(path.join(lockPath, 'owner.json'), { force: true });
    await fs.rmdir(lockPath);
  }
}

/**
 * Report lifecycle with an owner rule. start() makes this run the owner of the latest view by
 * replacing it with a 'running' marker (under the lock). finish() always writes an immutable,
 * exclusively created history file, then updates latest only while latest still carries this run's
 * ID (checked and replaced under the same lock). A newer running/aborted run is therefore never
 * displaced by an older run's result. A lock conflict leaves latest untouched.
 */
export async function createReleaseRunReport({ reportDir, baseName, version, scope, now = () => new Date(), lock = {} }) {
  const startedAt = now().toISOString();
  const runId = `${startedAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const historyDir = path.join(reportDir, `${baseName.replace(/-\d+(?:\.\d+){2,3}$/, '')}-history`);
  const latestPath = path.join(reportDir, `${baseName}.json`);
  const lockPath = path.join(reportDir, `${baseName}.lock`);
  const historyPath = path.join(historyDir, `${baseName}-${runId}.json`);
  const owner = { runId, pid: process.pid, startedAt };
  const readLatestRunId = async () => {
    try { return JSON.parse(await fs.readFile(latestPath, 'utf8'))?.runId ?? null; } catch { return null; }
  };
  return {
    runId, startedAt, latestPath, historyPath, lockPath,
    async start() {
      await fs.mkdir(historyDir, { recursive: true });
      await withReportLock(lockPath, owner, async () => {
        try {
          const previous = await fs.readFile(latestPath);
          const preserved = path.join(historyDir, `${baseName}-preserved-${createHash('sha256').update(previous).digest('hex').slice(0, 16)}.json`);
          await fs.writeFile(preserved, previous, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await writeAtomic(latestPath, `${JSON.stringify({ version, runId, status: 'running', startedAt, scope,
          note: 'Run started but not finished. If this remains, the run aborted; it is not release evidence.' }, null, 2)}\n`);
      }, lock);
    },
    async finish(report) {
      const text = `${JSON.stringify({ ...report, version, runId, startedAt, finishedAt: now().toISOString(), historyReport: path.basename(historyPath) }, null, 2)}\n`;
      await fs.writeFile(historyPath, text, { flag: 'wx' });
      try {
        return await withReportLock(lockPath, owner, async () => {
          const current = await readLatestRunId();
          if (current !== runId) return { latestUpdated: false, reason: current ? 'superseded-by-newer-run' : 'latest-unreadable', currentLatestRunId: current };
          await writeAtomic(latestPath, text);
          return { latestUpdated: true };
        }, lock);
      } catch (error) {
        if (error.code === 'RELEASE_REPORT_LOCK_CONFLICT') return { latestUpdated: false, reason: 'lock-conflict', holder: error.holder };
        throw error;
      }
    },
  };
}

/** Glob-Muster der electron-builder-Dateiliste als regulärer Ausdruck: ** über beliebige Ebenen, * und ? ohne Pfadtrenner (PG-6, Runde 2). */
export function builderPatternToRegExp(muster) {
  const teile = String(muster).split('/');
  let rx = '';
  teile.forEach((teil, index) => {
    const letzter = index === teile.length - 1;
    if (teil === '**') {
      rx += letzter ? '.*' : '(?:[^/]+/)*';
      return;
    }
    let segment = '';
    for (const zeichen of teil) {
      if (zeichen === '*') segment += '[^/]*';
      else if (zeichen === '?') segment += '[^/]';
      else segment += zeichen.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    rx += segment + (letzter ? '' : '/');
  });
  return new RegExp(`^${rx}$`, 'u');
}

/** Negierte files-Muster der Konfiguration als reguläre Ausdrücke. Eine unlesbare Konfiguration ergibt keine Ausschlüsse. */
export function excludedBuilderPatterns(text) {
  let files;
  try {
    files = parseBuilderConfig(text).files;
  } catch {
    return [];
  }
  return files.filter(muster => muster.startsWith('!')).map(muster => builderPatternToRegExp(muster.slice(1)));
}

/** Entfernt Dateien, die electron-builder.yml ausschließt. Der Verifier erwartet im Paket nur, was die Konfiguration einschließt. */
export function removeBuilderExclusions(files, text) {
  const ausschluesse = excludedBuilderPatterns(text);
  return files.filter(file => !ausschluesse.some(rx => rx.test(file)));
}
