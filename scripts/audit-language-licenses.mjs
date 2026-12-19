// License and source audit for the language resources that Draftbound ships (M5 inventory).
//
// The application no longer contains LanguageTool, a Java runtime or a bridge. This generator therefore describes
// only the remaining components (Orthos data, dictionaries, thesaurus, hyphenation, Hunspell WebAssembly and its npm
// loader packages) together with the license texts and source evidence they need, plus the attribution of the Orthos
// data and rule labels that derive from LanguageTool (LGPL-2.1-or-later).
//
// Strict rules:
//  - unknown or missing resources, license identifiers, archives and files stop generation;
//  - a Java, LanguageTool, bridge or JAR file in the shipped payload (or a leftover old resource directory) is an
//    error, never a silent selection (see auditShippedPayload);
//  - pinned external inputs (OpenThesaurus export and builders) are verified against their pins when a reader is given;
//    the command line always gives one (--w6-source-root).
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import releaseVersionModule from '../release-version.cjs';
import {collectOfflineNotices, noticePins, offlineMapping, verifyOfflineNotices} from './offline-notices.mjs';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {releaseVersion, windowsBuildVersion} = releaseVersionModule;
const LT_COMMIT = 'd342d2beca4b288e3034d0d2f35fdf58be583fa1';
export const ORTHOS_SOURCE_BUNDLE = Object.freeze({
  version: 'orthos-de-2026.12.1',
  sourcePath: 'LICENSES/source-runtime/orthos-de-2026.12.1-source.zip',
  companionPath: 'source-bundles/orthos-de-2026.12.1-source.zip',
  name: 'Orthos 2026.12.1 corresponding source bundle',
  size: 36498656,
  sha256: 'edb01192d4e70e88df2083af1f8d64ca7aae247f73fcbfd791feed4a31b3e685',
  runtimeManifestSha256: '3392068c2a9745f0dc509132cd5d042531bebcf5c7a00c7426dba78b2c2228da'
});
export const ORTHOS_DATA_SOURCES = Object.freeze([
  Object.freeze({
    name: 'Duden online',
    subject: 'Haustein',
    url: 'https://www.duden.de/rechtschreibung/Haustein',
    checkedOn: '2026-10-12',
    scope: 'One standalone noun lookup for word-form facts only; no article text or examples are included. Provider-page reuse licensing was not assessed.'
  }),
  Object.freeze({
    name: 'German Wiktionary',
    subject: 'Ortstein',
    url: 'https://de.wiktionary.org/w/index.php?title=Ortstein&oldid=9508271',
    revision: 9508271,
    licenseExpression: 'CC-BY-SA-4.0',
    scope: 'Standalone noun and inflection facts only; no definition or examples are included.'
  })
]);
// Reviewed license identifiers and the full text that ships for each. Anything else is an unknown license.
const LICENSES = {
  '0BSD': 'LICENSES/text/tslib-0BSD.txt',
  'ISC': 'LICENSES/text/remove-trailing-separator-ISC.txt',
  'BSD-3-Clause': 'LICENSES/text/BSD.txt',
  'BSD-2-Clause': 'LICENSES/text/BSD.txt',
  'CC-BY-SA-4.0': 'LICENSES/text/CC-BY-SA-4.0.txt',
  'CC0-1.0': 'LICENSES/text/CC0-1.0.txt',
  'GPL-2.0-only': 'LICENSES/text/GPL-2.0.txt',
  'GPL-3.0-only': 'LICENSES/text/GPL-3.0.txt',
  'LGPL-2.1-only': 'LICENSES/text/LGPL-2.1.txt',
  'LGPL-2.1-or-later': 'LICENSES/text/LGPL-2.1.txt',
  'MIT': 'LICENSES/text/MIT.txt',
  'MPL-1.1': 'LICENSES/text/MPL-1.1.html',
  'LicenseRef-English-Dictionary-Data': 'LICENSES/text/dictionary-en-notices.txt'
};
const ALLOWED_LICENSES = new Set(Object.keys(LICENSES));
const sourceArchiveLinks = {
  'german-pos-dict-1.2.4-source-a0d7adc94c13c0532e087b839159452663f7ea93.zip': 'https://github.com/languagetool-org/german-pos-dict/tree/a0d7adc94c13c0532e087b839159452663f7ea93',
  'hunspell-asm-v4.0.2-source.zip': 'https://github.com/kwonoj/hunspell-asm/tree/v4.0.2',
  'hunspell-v1.6.2-source.zip': 'https://github.com/hunspell/hunspell/tree/v1.6.2'
};
const sourceArchivePackages = {
  'german-pos-dict-1.2.4-source-a0d7adc94c13c0532e087b839159452663f7ea93.zip': 'german-pos-dict 1.2.4',
  'hunspell-asm-v4.0.2-source.zip': 'hunspell-asm 4.0.2',
  'hunspell-v1.6.2-source.zip': 'Hunspell 1.6.2'
};
// Directories of the old Java/LanguageTool resources. They must not exist any more, not even as leftovers.
const RETIRED_RESOURCE_DIRECTORIES = ['runtime', 'languagetool', 'bridge', 'java', 'upstream'];
const SHIPPED_LANGUAGE_RESOURCE = 'resources/language/licenses';

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function fail(message, code) { throw Object.assign(new Error(message), code ? {code} : {}); }
function relativeTo(projectRoot, p) { return path.relative(projectRoot, p).split(path.sep).join('/'); }
async function walk(projectRoot, directory) {
  const out = [];
  for (const item of await fs.readdir(directory, {withFileTypes: true})) {
    const full = path.join(directory, item.name);
    if (item.isSymbolicLink()) fail(`Symlink is not auditable: ${relativeTo(projectRoot, full)}`);
    if (item.isDirectory()) out.push(...await walk(projectRoot, full));
    else if (item.isFile()) out.push(full);
    else fail(`Unexpected filesystem entry: ${relativeTo(projectRoot, full)}`);
  }
  return out.sort((a, b) => relativeTo(projectRoot, a).localeCompare(relativeTo(projectRoot, b), 'en'));
}
async function inventory(projectRoot, prefix) {
  const files = await walk(projectRoot, path.join(projectRoot, prefix));
  return Promise.all(files.map(async full => {
    const bytes = await fs.readFile(full);
    return {path: relativeTo(projectRoot, full), size: bytes.length, sha256: sha256(bytes)};
  }));
}
async function exists(projectRoot, relative) { try { await fs.access(path.join(projectRoot, relative)); return true; } catch { return false; } }

// ---------------------------------------------------------------------------------------------------------------
// Orthos source bundle pin
// ---------------------------------------------------------------------------------------------------------------
export function assertOrthosSourcePin(size, digest) {
  if (size !== ORTHOS_SOURCE_BUNDLE.size) fail('ORTHOS_SOURCE_SIZE_MISMATCH');
  if (digest !== ORTHOS_SOURCE_BUNDLE.sha256) fail('ORTHOS_SOURCE_HASH_MISMATCH');
}
export async function readOrthosSourceBundle(projectRoot, sourcePath = ORTHOS_SOURCE_BUNDLE.sourcePath) {
  if (sourcePath !== ORTHOS_SOURCE_BUNDLE.sourcePath) fail('ORTHOS_SOURCE_UNEXPECTED_PATH');
  const segments = sourcePath.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.includes('\\') || segment.includes('\0')))
    fail('ORTHOS_SOURCE_UNSAFE_PATH');
  const base = path.resolve(projectRoot);
  const rootInfo = await fs.lstat(base);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) fail('ORTHOS_SOURCE_ROOT_NOT_DIRECTORY');
  const target = path.resolve(base, ...segments);
  const relative = path.relative(base, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) fail('ORTHOS_SOURCE_UNSAFE_PATH');
  let cursor = base;
  for (let index = 0; index < segments.length; index++) {
    cursor = path.join(cursor, segments[index]);
    const info = await fs.lstat(cursor);
    if (info.isSymbolicLink()) fail(`ORTHOS_SOURCE_SYMLINK: ${segments.slice(0, index + 1).join('/')}`);
    if (index < segments.length - 1 ? !info.isDirectory() : !info.isFile()) fail('ORTHOS_SOURCE_NOT_REGULAR_FILE');
  }
  const bytes = await fs.readFile(target);
  assertOrthosSourcePin(bytes.length, sha256(bytes));
  return bytes;
}

// ---------------------------------------------------------------------------------------------------------------
// Pinned inputs outside the application tree (frozen W6 sources). The reader is injected so that the check can be
// tested without those files and so that the command line cannot run without them.
// ---------------------------------------------------------------------------------------------------------------
export function createFrozenSourceReader(frozenRootArgument) {
  return async function readFrozenW6Source(sourcePath) {
    if (!frozenRootArgument) fail('Frozen W6 thesaurus inputs require --w6-source-root <path>; the source tree is read-only and is not copied into the application.');
    const base = path.resolve(frozenRootArgument);
    const target = path.resolve(base, ...sourcePath.split('/'));
    const relative = path.relative(base, target);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) fail(`Frozen W6 source path escapes its explicit root: ${sourcePath}`);
    const info = await fs.lstat(target);
    if (info.isSymbolicLink() || !info.isFile()) fail(`Frozen W6 source is not a regular file: ${sourcePath}`);
    return fs.readFile(target);
  };
}
export async function verifyFrozenSources(specs, readSource) {
  for (const item of specs) {
    const bytes = await readSource(item.sourcePath);
    if (bytes.length !== item.size || sha256(bytes) !== item.sha256) fail(`Pinned OpenThesaurus source changed: ${item.sourcePath}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// ZIP reading (source archives are inspected, not extracted)
// ---------------------------------------------------------------------------------------------------------------
function zipIndex(bytes) {
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > bytes.length) fail('Invalid ZIP: end record missing');
  const count = bytes.readUInt16LE(eocd + 10);
  let at = bytes.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) fail('Invalid ZIP central directory');
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    entries.push({name: bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8')});
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------------------------
// License identifiers
// ---------------------------------------------------------------------------------------------------------------
/** Splits an SPDX-like expression into identifiers; any identifier without a shipped reviewed text is an error. */
export function idList(expression) {
  const ids = expression.match(/LicenseRef-[A-Za-z0-9.-]+|[A-Za-z0-9.-]+/gu) ?? [];
  for (const id of ids) if (id !== 'OR' && id !== 'AND' && id !== 'WITH' && !ALLOWED_LICENSES.has(id)) fail(`Unknown license identifier: ${id}`);
  return ids.filter(id => id !== 'OR' && id !== 'AND' && id !== 'WITH');
}

// ---------------------------------------------------------------------------------------------------------------
// Package boundary and shipped payload
// ---------------------------------------------------------------------------------------------------------------
const FORBIDDEN_EXTENSION = /\.(?:jar|class|java|war|jmod|jsa)$/iu;
const FORBIDDEN_BASENAME = /^(?:java|javaw|javac|jlink)\.exe$|^(?:jvm|jli)\.dll$|^libjvm\.(?:so|dylib)$/iu;
const FORBIDDEN_PATH = /(?:^|\/)(?:languagetool|language-service)(?:\/|$)|^resources\/language\/(?:runtime|languagetool|bridge|java|upstream)(?:\/|$)|DraftboundLtBridge|(?:^|\/)org\/languagetool\//iu;
/** Returns the paths that are Java, LanguageTool, bridge or JAR payload. Paths use forward slashes. */
export function findJavaPayload(paths) {
  return paths.filter(p => FORBIDDEN_EXTENSION.test(p) || FORBIDDEN_BASENAME.test(p.split('/').pop()) || FORBIDDEN_PATH.test(p));
}
function failJavaPayload(offenders, where) {
  const list = offenders.slice(0, 8).join(', ') + (offenders.length > 8 ? `, ... (${offenders.length} in total)` : '');
  fail(`Java, LanguageTool, bridge or JAR payload found ${where}; it is not part of the application any more: ${list}`, 'LANGUAGE_PAYLOAD_JAVA_FORBIDDEN');
}
function globToRegExp(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') { source += '(?:.*/)?'; i += 2; } else { source += '.*'; i += 1; }
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  }
  return new RegExp(`^${source}$`, 'u');
}
function literalBase(pattern) {
  const parts = pattern.split('/');
  const literal = [];
  for (const part of parts) { if (/[*?]/u.test(part)) break; literal.push(part); }
  return literal.length === parts.length ? pattern : literal.join('/');
}
async function packageMetadata(projectRoot) {
  const yml = await fs.readFile(path.join(projectRoot, 'electron-builder.yml'), 'utf8');
  const lines = yml.split(/\r?\n/u);
  const fileLines = [];
  const resourcePairs = [];
  let section = '';
  let pendingFrom = null;
  for (const line of lines) {
    if (/^files:\s*$/u.test(line)) { section = 'files'; continue; }
    if (/^extraResources:\s*$/u.test(line)) { section = 'extraResources'; continue; }
    if (/^[A-Za-z][A-Za-z0-9_-]*:\s*$/u.test(line) && !line.startsWith('  ')) { section = ''; continue; }
    if (section === 'files' && /^\s{2}-\s/u.test(line)) fileLines.push(line.replace(/^\s{2}-\s/u, '').trim().replace(/^['"]|['"]$/gu, ''));
    if (section === 'extraResources') {
      const from = line.match(/^\s*-\s+from:\s*(.+)$/u)?.[1]?.trim();
      const to = line.match(/^\s+to:\s*(.+)$/u)?.[1]?.trim();
      if (from) pendingFrom = from;
      if (to && pendingFrom) { resourcePairs.push({from: pendingFrom, to}); pendingFrom = null; }
    }
  }
  const expectedResources = [[SHIPPED_LANGUAGE_RESOURCE, 'language/licenses'], [offlineMapping.from, offlineMapping.to]];
  const normalizedPairs = resourcePairs.map(x => [x.from.replace(/^['"]|['"]$/gu, ''), x.to.replace(/^['"]|['"]$/gu, '')]);
  const expectedKeys = new Set(expectedResources.map(([from, to]) => `${from} -> ${to}`));
  const actualKeys = new Set(normalizedPairs.map(([from, to]) => `${from} -> ${to}`));
  const missingMappings = [...expectedKeys].filter(key => !actualKeys.has(key));
  const unexpectedMappings = [...actualKeys].filter(key => !expectedKeys.has(key));
  if (missingMappings.length || unexpectedMappings.length || actualKeys.size !== normalizedPairs.length) {
    const retired = normalizedPairs.map(x => x[0]).filter(from => findJavaPayload([`${from}/x`]).length);
    if (retired.length) failJavaPayload(retired, 'in extraResources of electron-builder.yml');
    fail(`extraResources must equal the reviewed license directories; missing=${missingMappings.join(', ')} unexpected=${unexpectedMappings.join(', ')}`);
  }
  for (const pattern of ['LICENSES/text/**/*', 'LICENSES/npm-original-notices/**/*', 'THIRD_PARTY_NOTICES.md', 'language-resource-manifest.json']) if (!fileLines.includes(pattern)) fail(`Missing electron-builder files entry: ${pattern}`);
  for (const forbiddenPattern of ['LICENSES/**/*', 'LICENSES/source-jars/**/*', 'LICENSES/source-runtime/**/*', 'LICENSES/build-evidence/**/*']) {
    if (fileLines.includes(forbiddenPattern)) fail(`Overbroad license/source include in electron-builder files: ${forbiddenPattern}`);
  }
  const forbidden = ['resources/language/upstream', 'vendor-downloads/LanguageTool-20261005-snapshot.zip', 'vendor-downloads/temurin17-jre.zip', 'vendor-downloads/temurin17-jdk.zip', 'vendor-downloads/audit-only'];
  const packedSources = new Set(normalizedPairs.map(x => x[0]));
  if (fileLines.some(line => forbidden.some(prefix => line === prefix || line.startsWith(`${prefix}/`) || line.startsWith(`${prefix}/**`)))) fail('Full upstream/runtime staging unexpectedly matched a files entry');
  if ([...packedSources].some(x => forbidden.some(f => x === f || x.startsWith(`${f}/`)))) fail('A full upstream/runtime/audit-only staging path is in extraResources');
  const offendingPatterns = fileLines.filter(line => findJavaPayload([line.replace(/^!/u, '').replace(/\*+/gu, 'x')]).length && !line.startsWith('!'));
  if (offendingPatterns.length) failJavaPayload(offendingPatterns, 'in the files list of electron-builder.yml');
  return {
    builderConfig: 'electron-builder.yml',
    files: fileLines,
    largeSourceArchivePlacement: 'Corresponding source archives, required source bundles and build recipes are pinned for a separate release companion; no source archive or PDF is included in ASAR or installed resources.',
    extraResources: normalizedPairs.map(([from, to]) => ({from, to})),
    included: ['Language texts and npm notices in ASAR and external language/licenses. The reviewed offline catalog and documents are in resources/notices. Electron and Chromium notices accompany the executable. No Java runtime, LanguageTool or bridge is shipped.'],
    excluded: ['all source-jars, source-runtime archives, source PDFs, build evidence and build recipes from ASAR and installed resources; corresponding source files are copied and hash-verified in the separate release companion.', 'vendor-downloads/**, source-bundle QA files and raw/review lexicon inputs.']
  };
}
async function productionPackageNames(projectRoot) {
  const rootPackage = JSON.parse(await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8'));
  const seen = new Set();
  const queue = Object.keys(rootPackage.dependencies ?? {});
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    let pkg;
    try { pkg = JSON.parse(await fs.readFile(path.join(projectRoot, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    seen.add(name);
    queue.push(...Object.keys(pkg.dependencies ?? {}));
  }
  return [...seen].sort();
}
/**
 * Checks that the shipped payload contains no Java, LanguageTool, bridge or JAR file.
 * Fails (never selects) when
 *  - extraResources or the files list of electron-builder.yml name such a resource,
 *  - a retired resource directory (resources/language/runtime, languagetool, bridge, java, upstream) or the old
 *    language-service directory still exists,
 *  - any file that electron-builder would put into the application archive, into extraResources or from the production
 *    dependencies in node_modules has such a name.
 */
export async function auditShippedPayload(projectRoot = defaultRoot) {
  const packageInfo = await packageMetadata(projectRoot);
  const leftovers = [];
  for (const name of RETIRED_RESOURCE_DIRECTORIES) if (await exists(projectRoot, `resources/language/${name}`)) leftovers.push(`resources/language/${name}`);
  if (await exists(projectRoot, 'language-service')) leftovers.push('language-service');
  if (leftovers.length) failJavaPayload(leftovers, 'as leftover resource directories');

  const includes = packageInfo.files.filter(line => !line.startsWith('!'));
  const excludes = packageInfo.files.filter(line => line.startsWith('!')).map(line => globToRegExp(line.slice(1)));
  const excluded = relative => excludes.some(pattern => pattern.test(relative));
  const shipped = new Set();
  const visit = async (relative, isDirectory) => {
    if (isDirectory) {
      if (excluded(`${relative}/__probe__`)) return;
      const absolute = path.join(projectRoot, ...relative.split('/'));
      for (const item of await fs.readdir(absolute, {withFileTypes: true})) {
        const child = `${relative}/${item.name}`;
        if (item.isSymbolicLink()) fail(`Symlink is not auditable: ${child}`);
        if (item.isDirectory()) await visit(child, true);
        else if (item.isFile()) await visit(child, false);
        else fail(`Unexpected filesystem entry: ${child}`);
      }
    } else if (!excluded(relative)) shipped.add(relative);
  };
  for (const pattern of includes) {
    const base = literalBase(pattern);
    let info;
    try { info = await fs.lstat(path.join(projectRoot, ...base.split('/'))); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (info.isSymbolicLink()) fail(`Symlink is not auditable: ${base}`);
    const matcher = globToRegExp(pattern);
    if (info.isDirectory()) {
      const before = new Set(shipped);
      await visit(base, true);
      for (const file of [...shipped]) if (!before.has(file) && !matcher.test(file)) shipped.delete(file);
    } else await visit(base, false);
  }
  for (const {from} of packageInfo.extraResources) {
    for (const full of await walk(projectRoot, path.join(projectRoot, ...from.split('/')))) shipped.add(relativeTo(projectRoot, full));
  }
  // electron-builder takes the production dependencies (and theirs) from node_modules
  for (const name of await productionPackageNames(projectRoot)) {
    for (const full of await walk(projectRoot, path.join(projectRoot, 'node_modules', ...name.split('/')))) shipped.add(relativeTo(projectRoot, full));
  }
  const offenders = findJavaPayload([...shipped].sort());
  if (offenders.length) failJavaPayload(offenders, 'in the shipped payload');
  return {packageInfo, shippedFileCount: shipped.size};
}

// ---------------------------------------------------------------------------------------------------------------
// npm packages
// ---------------------------------------------------------------------------------------------------------------
async function inspectPackage(projectRoot, name) {
  const pkg = JSON.parse(await fs.readFile(path.join(projectRoot, 'node_modules', name, 'package.json'), 'utf8'));
  const lock = JSON.parse(await fs.readFile(path.join(projectRoot, 'package-lock.json'), 'utf8'));
  const locked = lock.packages[`node_modules/${name}`];
  if (!locked || locked.version !== pkg.version) fail(`package-lock mismatch for ${name}`);
  const files = await inventory(projectRoot, `node_modules/${name}`);
  if (!pkg.license || !locked.license) fail(`Unspecified npm package license for ${name}`);
  const expr = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
  if (!expr) fail(`Unrecognized npm license field for ${name}`);
  const licenseIds = expr.includes('BSD') ? ['MIT', 'BSD-3-Clause', 'LicenseRef-English-Dictionary-Data'] : [expr];
  if (name === 'hunspell-asm') licenseIds.splice(0, licenseIds.length, 'MIT', 'LGPL-2.1-only', 'GPL-2.0-only', 'MPL-1.1');
  if (name === 'dictionary-en') licenseIds.splice(0, licenseIds.length, 'MIT', 'BSD-3-Clause', 'LicenseRef-English-Dictionary-Data');
  for (const id of licenseIds) if (!ALLOWED_LICENSES.has(id)) fail(`Unknown npm license identifier ${id} for ${name}`);
  const metadataIds = idList(expr.replace(/\bBSD\b/gu, 'BSD-3-Clause'));
  if (metadataIds.some(id => !licenseIds.includes(id))) fail(`npm package license differs from the reviewed component policy for ${name}: ${expr}`);
  return {
    type: 'npm-production-package', name, version: pkg.version,
    sourceUrl: pkg.repository?.url ?? pkg.repository ?? pkg.homepage ?? locked.resolved,
    resolvedTarball: locked.resolved, integrity: locked.integrity,
    licenseExpression: name === 'hunspell-asm' ? 'MIT wrapper AND (LGPL-2.1 OR GPL-2.0 OR MPL-1.1 embedded Hunspell engine)' : name === 'dictionary-en' ? 'MIT AND BSD-3-Clause; source data notices recorded separately' : expr, licenseIds,
    licenseEvidence: `package.json license field (${expr}); package-lock.json pins tarball and integrity`,
    copyright: pkg.author ? [String(pkg.author)] : ['See package LICENSE and upstream authors'],
    licenseTextRefs: name === 'dictionary-en'
      ? ['LICENSES/text/dictionary-en-notices.txt', 'LICENSES/text/MIT.txt', 'LICENSES/text/BSD.txt']
      : name === 'hunspell-asm'
        ? ['LICENSES/text/hunspell-asm-MIT.txt', 'LICENSES/text/GPL-2.0.txt', 'LICENSES/text/LGPL-2.1.txt', 'LICENSES/text/MPL-1.1.html']
        : [],
    files
  };
}
async function inspectNpmDependencyClosure(projectRoot, rootPackageName, npmLock) {
  const seen = new Map();
  async function visit(name) {
    if (seen.has(name)) return;
    const packageRelative = `node_modules/${name}`;
    const pkg = JSON.parse(await fs.readFile(path.join(projectRoot, packageRelative, 'package.json'), 'utf8'));
    const locked = npmLock.packages[packageRelative];
    if (!locked || locked.version !== pkg.version || !locked.resolved || !locked.integrity || !locked.license || !pkg.license) fail(`Unpinned or unlicensed runtime dependency ${name}`);
    const expression = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
    if (!expression) fail(`Unrecognized npm license field for ${name}`);
    const ids = idList(expression.replace(/\bBSD\b/u, 'BSD-3-Clause'));
    if (!ids.length) fail(`No recognized license identifiers for npm runtime dependency ${name}`);
    const normalizedLockLicense = String(locked.license).replace(/\bBSD\b/u, 'BSD-3-Clause');
    if (idList(normalizedLockLicense).join('|') !== ids.join('|')) fail(`package-lock license metadata disagrees for npm runtime dependency ${name}`);
    const refs = [...new Set(ids.map(id => LICENSES[id]).filter(Boolean))];
    if (refs.length !== ids.length) fail(`Missing full license text for npm runtime dependency ${name}`);
    seen.set(name, {
      name: pkg.name,
      version: pkg.version,
      sourceUrl: pkg.repository?.url ?? pkg.repository ?? pkg.homepage ?? locked.resolved,
      resolvedTarball: locked.resolved,
      integrity: locked.integrity,
      licenseExpression: expression,
      licenseIds: ids,
      licenseTextRefs: refs,
      copyright: pkg.author ? [String(pkg.author)] : ['See the package license and source archive'],
      files: await inventory(projectRoot, packageRelative)
    });
    for (const dependency of Object.keys(pkg.dependencies ?? {}).sort()) await visit(dependency);
  }
  const rootPkg = JSON.parse(await fs.readFile(path.join(projectRoot, 'node_modules', rootPackageName, 'package.json'), 'utf8'));
  for (const dependency of Object.keys(rootPkg.dependencies ?? {}).sort()) await visit(dependency);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

// ---------------------------------------------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------------------------------------------
/**
 * Builds the manifest from the current files and pinned metadata.
 * @param {{projectRoot?: string, readExternalSource?: (sourcePath: string) => Promise<Buffer>}} [options]
 *   readExternalSource verifies the pinned OpenThesaurus inputs outside the application tree; without it the result
 *   reports externalSourcesVerified: false and the command line refuses to write or accept it.
 * @returns {Promise<{manifest: object, externalSourcesVerified: boolean}>}
 */
export async function buildManifest({projectRoot = defaultRoot, readExternalSource = null} = {}) {
  const {prepareLanguageLicenseStaging} = await import('./prepare-language-license-staging.mjs');
  const {packageInfo} = await auditShippedPayload(projectRoot);
  const dictFiles = await inventory(projectRoot, 'dictionaries');
  const lexiconRuntime = await fs.readFile(path.join(projectRoot, 'language-engine/lexicon-runtime.mjs'));
  const lexiconRuntimeInventory = await inventory(projectRoot, 'lexicon/runtime');
  const typoFiles = lexiconRuntimeInventory.filter(file => file.path === 'lexicon/runtime/misspellings.json');
  const morphologyFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/morphology-de/'));
  const expectedMorphologyNames = ['NOTICE.txt', 'german.dict', 'german.info', 'german_synth.dict', 'german_synth.info', 'manifest.json'];
  if (morphologyFiles.length !== expectedMorphologyNames.length || morphologyFiles.some(file => !expectedMorphologyNames.includes(path.basename(file.path)))) fail('Unreviewed extracted morphology file');
  const morphologyManifestBytes = await fs.readFile(path.join(projectRoot, 'lexicon/runtime/morphology-de/manifest.json'));
  const morphologyManifest = JSON.parse(morphologyManifestBytes.toString('utf8'));
  for (const [name, pin] of Object.entries(morphologyManifest.files)) {
    const record = morphologyFiles.find(file => path.basename(file.path) === name);
    if (!record || record.size !== pin.bytes || record.sha256 !== pin.sha256) fail(`Extracted morphology differs from its pin: ${name}`);
  }
  const orthosFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/orthos-de/'));
  const orthosNames = ['NOTICE.txt', 'manifest.json', 'orthos-de.dafsa', 'orthos-de.payloads.bin', 'orthos-de.ranks.bin', 'orthos-de.meta.json'];
  if (orthosFiles.length !== 6 || orthosFiles.some(file => !orthosNames.includes(path.basename(file.path)))) fail('Unreviewed Orthos artifact file');
  const orthosManifestBytes = await fs.readFile(path.join(projectRoot, 'lexicon/runtime/orthos-de/manifest.json'));
  if (sha256(orthosManifestBytes) !== ORTHOS_SOURCE_BUNDLE.runtimeManifestSha256) fail('Orthos 2026.12.1 manifest pin changed');
  const orthosManifest = JSON.parse(orthosManifestBytes);
  if (orthosManifest.artifactVersion !== ORTHOS_SOURCE_BUNDLE.version || orthosManifest.files.length !== 5) fail('Orthos artifact is not the reviewed 2026.12.1 six-file runtime set');
  for (const pin of orthosManifest.files) {
    const record = orthosFiles.find(file => path.basename(file.path) === pin.name);
    if (!record || record.size !== pin.bytes || record.sha256 !== pin.sha256) fail(`Orthos artifact mismatch: ${pin.name}`);
  }
  const lexiconFiles = [...lexiconRuntimeInventory.filter(file => file.path !== 'lexicon/runtime/misspellings.json' && !file.path.startsWith('lexicon/runtime/morphology-de/') && !file.path.startsWith('lexicon/runtime/orthos-de/')), {path: 'language-engine/lexicon-runtime.mjs', size: lexiconRuntime.length, sha256: sha256(lexiconRuntime)}];
  const sourceFiles = await inventory(projectRoot, 'LICENSES');
  const orthosSourceBytes = await readOrthosSourceBundle(projectRoot);
  const orthosSourceArchive = {path: ORTHOS_SOURCE_BUNDLE.companionPath, sourcePath: ORTHOS_SOURCE_BUNDLE.sourcePath, name: ORTHOS_SOURCE_BUNDLE.name, kind: 'source-archive', size: orthosSourceBytes.length, sha256: sha256(orthosSourceBytes), packaged:false};
  const openThesaurusSourceSpecs=[
    {path: 'source-bundles/openthesaurus/OpenThesaurus-Textversion.zip', sourcePath: 'data/external/openthesaurus/OpenThesaurus-Textversion.zip', sourceRoot:'orthos-w6', name: 'OpenThesaurus original text export and license', kind: 'source-archive', size: 1607147, sha256: 'e7004d4d57a0de9226ccf5176aa589a49a85282b38866a5b5697fd3e9272d253', sourceUrl: 'https://openthesaurus.de/export/OpenThesaurus-Textversion.zip', packaged:false},
    {path: 'build-recipes/build-thesaurus.mjs', sourcePath: 'tools/thesaurus/build-thesaurus.mjs', sourceRoot:'orthos-w6', name: 'OpenThesaurus filter and data builder', kind: 'build-recipe', size: 9317, sha256: '8c04162afe74438d60a6519cc35ed04c6ad83cabb8f465c0d8273122b30e1ab7', packaged:false},
    {path: 'build-recipes/thesaurus-registers.mjs', sourcePath: 'tools/thesaurus/registers.mjs', sourceRoot:'orthos-w6', name: 'OpenThesaurus register-label filter table', kind: 'build-recipe', size: 5159, sha256: '907d7c6eb577c124e1ccc8bf88d94436a1b4c62b6e0621f7bef6c7886bd5ca95', packaged:false}
  ];
  if (readExternalSource) await verifyFrozenSources(openThesaurusSourceSpecs, readExternalSource);

  const dictionaryPkg = await inspectPackage(projectRoot, 'dictionary-en');
  const wasmPkg = await inspectPackage(projectRoot, 'hunspell-asm');
  const npmLock = JSON.parse(await fs.readFile(path.join(projectRoot, 'package-lock.json'), 'utf8'));
  const transitive = await inspectNpmDependencyClosure(projectRoot, 'hunspell-asm', npmLock);
  const packages = JSON.parse(await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8'));
  const dictionarySourceManifest = JSON.parse(await fs.readFile(path.join(projectRoot, 'dictionaries/sources.json'), 'utf8'));
  const sourceArchives = [];
  for (const file of sourceFiles.filter(x => /\.(?:zip|jar)$/iu.test(x.path) && x.path.startsWith('LICENSES/source-jars/'))) {
    const basename = path.basename(file.path);
    const entries = zipIndex(await fs.readFile(path.join(projectRoot, file.path)));
    if (!sourceArchivePackages[basename]) fail(`Unclassified source archive: ${file.path}`);
    if (entries.some(e => /(?:^|\/)(?:win32-x86-64\/hunspell\.dll|linux-x86-64\/libhunspell\.so|darwin-(?:x86-64|aarch64)\/libhunspell\.dylib)$/iu.test(e.name))) fail(`Source archive embeds a platform-native Hunspell library: ${file.path}`);
    sourceArchives.push({path: `source-jars/${basename}`, sourcePath: file.path, kind: 'source-archive', packaged: false, size: file.size, sha256: file.sha256, name: sourceArchivePackages[basename], sourceUrl: sourceArchiveLinks[basename] ?? 'https://repo.maven.apache.org/maven2/ (source archive filename pins artifact/version)', modified: false, embeddedEntryCount: entries.length, sourceOnlySanitized: false});
  }
  const expectedSourceArchiveCount = Object.keys(sourceArchivePackages).length;
  if (sourceArchives.length !== expectedSourceArchiveCount) fail(`Source archive inventory mismatch: expected ${expectedSourceArchiveCount}, found ${sourceArchives.length}`);
  const hunspellGuide = {
    path: 'build-recipes/Hunspell.md', sourcePath: 'tools/hunspell/Build.md',
    name: 'Hunspell source and upstream build references', kind: 'build-recipe', packaged: false,
    size: 3750, sha256: 'ed4e43f41e829786c76bce89c57d678b11d4fcb2bb11bb6d40e8567f6ec30b28'
  };
  const guide = await fs.readFile(path.join(projectRoot, hunspellGuide.sourcePath));
  if (guide.length !== hunspellGuide.size || sha256(guide) !== hunspellGuide.sha256) fail('Hunspell build references changed');
  const sourceCompanionFiles=[
    hunspellGuide,
    ...sourceArchives,
    orthosSourceArchive,
    ...openThesaurusSourceSpecs
  ].sort((a, b) => a.path.localeCompare(b.path, 'en'));
  if (new Set(sourceCompanionFiles.map(item => item.path)).size !== sourceCompanionFiles.length) fail('Duplicate path in separate source companion inventory');
  if(sourceCompanionFiles.some(item=>item.packaged!==false)) fail('Every separate source-companion entry must be explicitly external with packaged:false');

  const staging = await prepareLanguageLicenseStaging({projectRoot});
  if (!staging.passed) fail(`Staged runtime license texts/notices differ from reviewed inputs: ${JSON.stringify({missing: staging.missing, unexpected: staging.unexpected, mismatched: staging.mismatched})}`);
  const stagedLicenseFiles = await inventory(projectRoot, SHIPPED_LANGUAGE_RESOURCE);
  const packagedLicenseFiles = sourceFiles.filter(file => file.path.startsWith('LICENSES/text/') || file.path.startsWith('LICENSES/npm-original-notices/'));
  const dialectFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/dialect/'));
  const historicalFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/historical/'));
  const valencyFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/valency/'));
  const spellingPolicyFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/spelling-policy-v1/'));
  const thesaurusFiles = lexiconRuntimeInventory.filter(file => file.path.startsWith('lexicon/runtime/thesaurus/'));
  const hyphenationBytes = await fs.readFile(path.join(projectRoot, 'language-engine/hyphen-de-1996.mjs'));
  const hyphenationFiles = [{path: 'language-engine/hyphen-de-1996.mjs', size: hyphenationBytes.length, sha256: sha256(hyphenationBytes)}];
  const reviewedMorphologyFiles = lexiconFiles.filter(file => file.path !== 'language-engine/lexicon-runtime.mjs'
    && !file.path.startsWith('lexicon/runtime/dialect/') && !file.path.startsWith('lexicon/runtime/historical/')
    && !file.path.startsWith('lexicon/runtime/spelling-policy-v1/') && !file.path.startsWith('lexicon/runtime/thesaurus/')
    && !file.path.startsWith('lexicon/runtime/valency/'));
  const fileGroups = [
    {id: 'draftbound-orthos-de', licenseScope: 'Composite Orthos 2026.12.1 runtime. The derived frami word-form work uses GPL-3.0-only; the selected official wordlist, Wiktionary facts, german-pos-dict and wordfreq contributions retain their distinct CC BY 4.0 or CC BY-SA 4.0 attribution as documented in NOTICE. The Haustein Duden lookup and Ortstein Wiktionary revision 9508271 are listed separately in the German spelling runtime component dataSources. No single CC BY-SA license is assigned to the complete artifact.', files: orthosFiles},
    {id: 'authored-misspelling-examples', licenseScope: 'Eight original synthetic typo/correction examples designated CC0-1.0; advisory only', files: typoFiles},
    {id: 'reviewed-german-lexicon', licenseScope: 'Reviewed morphology facts adapted from German Wiktionary under CC-BY-SA-4.0; source revisions and attribution retained. This group excludes the separately classified dialect, historical, valency, spelling-policy and thesaurus data, and excludes Draftbound code.', files: reviewedMorphologyFiles},
    {id: 'extracted-german-pos-dict', licenseScope: 'Byte-identical german-pos-dict 1.2.4 dictionaries under CC-BY-SA-4.0; NOTICE and existing corresponding source archive retained', files: morphologyFiles},
    {id: 'w6-dialect-words', licenseScope: 'Mixed editorial list and Wiktionary markers. CC BY-SA 4.0 applies to sourced Wiktionary markers/revision IDs only; the curated editorial list has separate authorship and source notes.', files: dialectFiles},
    {id: 'w6-historical-spelling', licenseScope: 'Historical spelling forms adapted from German Wiktionary under CC BY-SA 4.0. See LICENSES/text/Wiktionary-credits.txt for the 6,402 source revisions.', files: historicalFiles},
    {id: 'w6-valency-data', licenseScope: 'German Wiktionary verb titles and grammatical data with separate editorial fields. See LICENSES/text/Wiktionary-credits.txt. UD corpora were used for evaluation.', files: valencyFiles},
    {id: 'w6-spelling-policy', licenseScope: 'Exact spelling/status flags only; provider-page reuse licensing is explicitly unassessed in source-notice.txt. No provider text is included and no license grant is asserted.', files: spellingPolicyFiles},
    {id: 'w6-openthesaurus', licenseScope: 'OpenThesaurus data; Draftbound selects the LGPL-2.1 option and retains OpenThesaurus attribution and the complete license text.', files: thesaurusFiles},
    {id: 'w6-german-hyphenation-patterns', licenseScope: 'Generated German TeX hyphenation patterns under MIT; the upstream copyright and complete permission notice are retained in the generated module.', files: hyphenationFiles},
    {id: 'root-hunspell-dictionaries-and-notices', licenseScope: 'Unmodified LibreOffice/frami German DE-AT/DE-DE/DE-CH dictionary set and included license/readme files', files: dictFiles},
    {id: 'license-texts-and-original-notices', licenseScope: 'Only full license texts and original npm package notices included in app.asar and staged external language/licenses. Corresponding source archives are separate companion files.', files: packagedLicenseFiles},
    {id: 'language-license-notices', licenseScope: 'Runtime copies of all LICENSES/text and LICENSES/npm-original-notices files; exact source copies and hashes are checked before manifest generation.', files: stagedLicenseFiles},
    {id: 'npm-dictionary-en', licenseScope: 'Pinned runtime package plus its complete in-package notice and dictionary files', files: dictionaryPkg.files},
    {id: 'npm-hunspell-asm', licenseScope: 'Pinned runtime wrapper, loader module and compiled WebAssembly JavaScript', files: wasmPkg.files},
    ...transitive.map(x => ({id: `npm-${x.name}`, licenseScope: `Runtime transitive package ${x.name}`, files: x.files}))
  ];
  const textInventory = sourceFiles.filter(x => x.path.startsWith('LICENSES/text/'));
  const missingLicenseText = [];
  for (const ref of new Set(Object.values(LICENSES))) if (!(await exists(projectRoot, ref))) missingLicenseText.push(ref);
  if (missingLicenseText.length) fail(`Missing license text(s): ${missingLicenseText.join(', ')}`);
  const ownLexicon = await fs.readFile(path.join(projectRoot, 'language-engine/lexicons.mjs'));

  const manifest = {
    schemaVersion: 1,
    product: {name: 'Draftbound', version: releaseVersion(packages), buildVersion: windowsBuildVersion(packages), generatedFromSnapshot: '2026-10-05'},
    audit: {scope: 'Actual language resources and language-related production dependencies distributed by the current electron-builder configuration; no claim that this is a whole-application SPDX inventory.', strict: true, unknownLicensePolicy: 'Hard fail. Every selected package and data resource has an explicit reviewed license expression; unclassified resources or archives stop generation.', generatedBy: 'scripts/audit-language-licenses.mjs --write-manifest', sourceEvidenceRule: 'Prefer the embedded license files and package metadata of each resource; use pinned source evidence in the component entry only where the resource carries none.'},
    upstreamPins: {
      dictionaries: {libreOfficeCommit: '32b006a2c22a4ac7e8ed3f03346f7b3d85a970a4', sourceUrl: 'https://github.com/LibreOffice/dictionaries/tree/32b006a2c22a4ac7e8ed3f03346f7b3d85a970a4/de', unchangedByteHashesFromCommit: dictionarySourceManifest.files.filter(x => /^(?:de_AT|de_DE|de_CH)_frami\.(?:aff|dic)$/u.test(x.file)), downloadManifestHadMovableMasterUrls: true},
      hunspellWasm: {wrapper: {name: 'hunspell-asm', version: wasmPkg.version, licenseExpression: 'MIT AND (LGPL-2.1-only OR GPL-2.0-only OR MPL-1.1)', sourceUrl: 'https://github.com/kwonoj/hunspell-asm/tree/v4.0.2', sourceArchive: sourceArchives.find(x => x.path.endsWith('hunspell-asm-v4.0.2-source.zip'))}, engine: {name: 'Hunspell', version: '1.6.2', selectedBuildTag: 'fc6a952-200131', licenseExpression: 'LGPL-2.1-only OR GPL-2.0-only OR MPL-1.1', sourceUrl: 'https://github.com/hunspell/hunspell/tree/v1.6.2', sourceArchive: sourceArchives.find(x => x.path.endsWith('hunspell-v1.6.2-source.zip'))}, buildSource: hunspellGuide, selectedEngineLicense: 'MPL-1.1', transitiveLoaderPackages: transitive},
      authoredFantasyLexicon: {name: 'Draftbound-authored German and English fantasy forms', revision: 'draftbound-fantasy-de-en-1', sourceFile: 'language-engine/lexicons.mjs', sourceSha256: sha256(ownLexicon), entryCount: 28, thirdPartySource: null, licenseExpression: 'CC0-1.0', licenseText: LICENSES['CC0-1.0'], authorization: 'The newly authored vocabulary text is designated CC0-1.0; this applies only to these 28 entries and does not cover other Draftbound code or user content.'},
      languageToolDerivedData: {name: 'LanguageTool', commit: LT_COMMIT, sourceUrl: `https://github.com/languagetool-org/languagetool/tree/${LT_COMMIT}`, licenseExpression: 'LGPL-2.1-or-later', scope: 'Data and rule origin only. No LanguageTool code, Java runtime or bridge is part of the application. Orthos spelling data (valid and forbidden word forms of the SP-LX update) and the origin labels of migrated rules derive from LanguageTool resources; the LGPL-2.1 text stays in LICENSES/text/LGPL-2.1.txt and the origin is recorded in THIRD_PARTY_NOTICES.md.'}
    },
    components: [
      {type: 'Draftbound-authored typo examples', name: 'Common misspelling examples', version: '2026.10.1', licenseExpression: 'CC0-1.0', licenseIds: ['CC0-1.0'], copyright: ['Original synthetic Draftbound examples designated CC0-1.0'], notices: ['LICENSES/text/Draftbound-Lexicon-Notice.txt', LICENSES['CC0-1.0']], files: typoFiles},
      {type: 'German morphology seed and reviewed delta', name: 'Draftbound reviewed German lexicon', version: '2026.10.5', sourceUrl: 'https://de.wiktionary.org/', licenseExpression: 'CC-BY-SA-4.0', licenseIds: ['CC-BY-SA-4.0'], copyright: ['German Wiktionary contributors; pinned entry revisions and contributor history links in LICENSES/text/Draftbound-Lexicon-Notice.txt'], modified: 'Selected explicit number and verb forms projected into Draftbound schema; no definitions/examples', notices: ['LICENSES/text/Draftbound-Lexicon-Notice.txt', LICENSES['CC-BY-SA-4.0']], files: reviewedMorphologyFiles},
      {type: 'Extracted German morphology dictionaries', name: 'german-pos-dict (byte-identical extracted dictionaries)', version: '1.2.4', licenseExpression: 'CC-BY-SA-4.0', licenseIds: ['CC-BY-SA-4.0'], derivedFrom: `german-pos-dict 1.2.4 as built into the jar of the LanguageTool distribution (commit ${LT_COMMIT}); the jar is no longer shipped, the extracted dictionaries keep their own pins in lexicon/runtime/morphology-de/manifest.json`, modified: false, notices: ['lexicon/runtime/morphology-de/NOTICE.txt', LICENSES['CC-BY-SA-4.0']], files: morphologyFiles},
      {type: 'German dialect spellings', name: 'Draftbound dialect word list', licenseExpression: null, licenseReviewStatus: 'mixed-source-scope-review-required', licenseScope: 'CC BY-SA 4.0 applies only to sourced Wiktionary markers/revision IDs; the curated editorial list has separate authorship and source notes.', notices: ['lexicon/runtime/dialect/dialect-words.mjs', 'LICENSES/text/Wiktionary-credits.txt'], files: dialectFiles},
      {type: 'Historical spelling data', name: 'Draftbound historical spellings', licenseExpression: 'CC-BY-SA-4.0', licenseScope: 'Selected and normalized historical forms from German Wiktionary.', notices: ['LICENSES/text/Wiktionary-credits.txt', LICENSES['CC-BY-SA-4.0']], files: historicalFiles},
      {type: 'German valency data', name: 'Draftbound German valency table', licenseExpression: null, licenseReviewStatus: 'mixed-source-scope-review-required', licenseScope: 'CC BY-SA 4.0 applies to the Wiktionary contributions. Editorial fields and separate reference checks are described in the credits.', notices: ['LICENSES/text/Wiktionary-credits.txt'], files: valencyFiles},
      {type: 'German spelling policies', name: 'Draftbound spelling policy facts', licenseExpression: null, licenseReviewStatus: 'provider-page-reuse-unassessed', licenseScope: 'Only target spellings and status flags are included; provider-page reuse licensing is unassessed and no provider article text is included.', notices: ['lexicon/runtime/spelling-policy-v1/source-notice.txt'], files: spellingPolicyFiles},
      {type: 'German thesaurus data', name: 'OpenThesaurus German synonym data', licenseExpression: 'LGPL-2.1-only', licenseIds: ['LGPL-2.1-only'], licenseScope: 'Draftbound selects the LGPL-2.1 option; the alternate CC BY-SA option is not selected.', copyright: ['OpenThesaurus.de; Daniel Naber'], sourceUrl: 'https://openthesaurus.de/', notices: ['lexicon/runtime/thesaurus/LICENSE-openthesaurus.txt'], sourceArchive: openThesaurusSourceSpecs[0], buildRecipes: openThesaurusSourceSpecs.slice(1), files: thesaurusFiles},
      {type: 'German hyphenation patterns', name: 'TeX hyph-de-1996 derived patterns', licenseExpression: 'MIT', licenseIds: ['MIT'], sourceUrl: 'https://repo.or.cz/w/wortliste.git?a=commit;h=304aaa2188a75e57afe36bad0443d90a9c715b8e', copyright: ['Stephan Hennig, Werner Lemberg, Günter Milde, Sander van Geloven, Georg Pfeiffer, Gisbert W. Selke, Tobias Wendorf, Keno Wehr'], notices: ['Complete MIT notice is retained in the generated module.'], modified: 'Generated front-coded pattern table from the pinned TeX pattern source.', files: hyphenationFiles},
      {type: 'German spelling runtime', name: 'Draftbound Orthos German dictionary', version: ORTHOS_SOURCE_BUNDLE.version, licenseExpression: 'GPL-3.0-only', licenseIds: ['GPL-3.0-only'], licenseScope: 'The derived frami word-form work uses GPL-3.0-only; separate official wordlist CC BY 4.0 and Wiktionary/german-pos-dict/wordfreq CC BY-SA 4.0 attribution requirements are retained in NOTICE. This is not a blanket CC BY-SA grant for the complete output. The 2026.10.6 standalone facts for Haustein (one Duden lookup; no page text or examples and no Duden reuse-license assertion) and Ortstein (German Wiktionary revision 9508271 under CC BY-SA 4.0) are recorded separately in dataSources.', dataSources: ORTHOS_DATA_SOURCES, modified: true, notices: ['lexicon/runtime/orthos-de/NOTICE.txt', LICENSES['GPL-3.0-only']], files: orthosFiles, sourceArchive: orthosSourceArchive},
      {type: 'German spelling dictionaries', name: 'LibreOffice/frami Hunspell dictionaries', version: '20161207+frami20170109', sourceUrl: 'https://github.com/LibreOffice/dictionaries/tree/32b006a2c22a4ac7e8ed3f03346f7b3d85a970a4/de', licenseExpression: 'GPL-2.0-only OR GPL-3.0-only', licenseIds: ['GPL-2.0-only', 'GPL-3.0-only'], copyright: ['Base dictionary: Bjoern Jacke (igerman98); frami additions: Franz Michael Baumann'], modified: false, notices: ['dictionaries/README_de_DE_frami.txt', 'dictionaries/COPYING_GPLv2', 'dictionaries/COPYING_GPLv3', 'LICENSES/text/GPL-2.0.txt', 'LICENSES/text/GPL-3.0.txt'], sourceFiles: dictFiles.filter(x => /(?:de_AT|de_DE|de_CH)_frami\.(?:aff|dic)$/u.test(x.path))},
      {type: 'English spelling dictionary', name: 'dictionary-en / SCOWL en_US size 60', version: dictionaryPkg.version, sourceUrl: 'https://github.com/wooorm/dictionaries/tree/main/dictionaries/en', licenseExpression: 'MIT AND BSD-3-Clause AND LicenseRef-English-Dictionary-Data', licenseIds: dictionaryPkg.licenseIds, copyright: ['Titus Wormer; underlying datasets retain their individual attributions in the bundled license text'], modified: false, notices: dictionaryPkg.licenseTextRefs, sourceArchive: {resolvedTarball: dictionaryPkg.resolvedTarball, integrity: dictionaryPkg.integrity}, files: dictionaryPkg.files},
      {type: 'Hunspell WebAssembly', name: 'hunspell-asm and Hunspell engine', version: wasmPkg.version, sourceUrl: 'https://github.com/kwonoj/hunspell-asm/tree/v4.0.2', licenseExpression: 'MIT AND (LGPL-2.1-only OR GPL-2.0-only OR MPL-1.1)', licenseIds: wasmPkg.licenseIds, copyright: ['Wrapper: OJ Kwon; Hunspell: Hunspell contributors; preserve all upstream source notices'], modified: false, notices: wasmPkg.licenseTextRefs, sourceArchives: [sourceArchives.find(x => x.path.endsWith('hunspell-asm-v4.0.2-source.zip')), sourceArchives.find(x => x.path.endsWith('hunspell-v1.6.2-source.zip'))], transitivePackages: transitive, files: wasmPkg.files},
      {type: 'Draftbound-authored lexicon', name: 'Fantasy vocabulary overlays', version: 'draftbound-fantasy-de-en-1', sourceUrl: null, licenseExpression: 'CC0-1.0', licenseIds: ['CC0-1.0'], copyright: ['Newly authored Draftbound vocabulary text designated CC0-1.0'], modified: false, notices: [LICENSES['CC0-1.0']], sourceFile: 'language-engine/lexicons.mjs', sourceSha256: sha256(ownLexicon)}
    ],
    npmRuntimePackages: {dictionaryEn: dictionaryPkg, hunspellAsm: wasmPkg, wasmLoaderDependencies: transitive},
    fileGroups,
    sourceArtifacts: {
      separateSourceCompanion: {delivery: 'separate-from-application-and-installer', files: sourceCompanionFiles},
      deliveredSourceJarsAndArchives: sourceCompanionFiles.filter(item => item.kind === 'source-archive')
    },
    packaging: {...packageInfo, offlineNotices: noticePins(await collectOfflineNotices(projectRoot))},
    licenseTexts: textInventory,
    knownLimitations: [
      'This is a language-resource audit, not the legal opinion of counsel or a whole-application license scan.',
      'English SCOWL-derived data contains multiple upstream works with individual terms; all known attribution/reproduction requirements are preserved in dictionary-en-notices.txt. Review that text before redistributing the English wordlist outside this application context.',
      'LanguageTool and Java were removed from the application (M5). Data and rule origins derived from LanguageTool stay attributed (upstreamPins.languageToolDerivedData). The GCC, MinGW-w64 and build-evidence files were removed with the native Hunspell DLL they belonged to (the Hunspell WebAssembly build uses Emscripten and references none of them).',
      'The generator scripts/audit-language-licenses.mjs reproduces this manifest from the M5 inventory and rejects any Java, LanguageTool, bridge or JAR payload. The OpenThesaurus export and its builders are pinned inputs outside the application tree and are verified when the generator is run with --w6-source-root.'
    ]
  };
  // The manifest itself must not describe any Java, LanguageTool, bridge or JAR file.
  const listed = new Set();
  const collect = value => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      if (typeof value.path === 'string' && typeof value.sha256 === 'string') listed.add(value.path);
      Object.values(value).forEach(collect);
    }
  };
  collect(manifest);
  const manifestOffenders = findJavaPayload([...listed]);
  if (manifestOffenders.length) failJavaPayload(manifestOffenders, 'in the manifest inventory');
  return {manifest, externalSourcesVerified: readExternalSource !== null};
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
/** Canonical manifest text. */
export function serializeManifest(manifest) { return `${JSON.stringify(manifest, null, 2)}\n`; }

async function main() {
  const optionIndex = process.argv.indexOf('--w6-source-root');
  const readExternalSource = createFrozenSourceReader(optionIndex >= 0 ? process.argv[optionIndex + 1] : null);
  const manifestPath = path.join(defaultRoot, 'language-resource-manifest.json');
  const {manifest: current, externalSourcesVerified} = await buildManifest({readExternalSource});
  if (!externalSourcesVerified) fail('Pinned external sources were not verified.');
  const serialized = serializeManifest(current);
  if (process.argv.includes('--write-manifest')) {
    await fs.writeFile(manifestPath, serialized, 'utf8');
    console.log(`Wrote ${relativeTo(defaultRoot, manifestPath)} (${current.components.length} components; ${current.sourceArtifacts.deliveredSourceJarsAndArchives.length} source archives).`);
    return;
  }
  const expected = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (JSON.stringify(stable(expected)) !== JSON.stringify(stable(current))) fail('Manifest differs from current files or pinned metadata. Review changes and regenerate only after a fresh license audit.');
  await verifyOfflineNotices();
  console.log(JSON.stringify({status: 'PASS', manifest: relativeTo(defaultRoot, manifestPath), components: current.components.length, sourceArchives: current.sourceArtifacts.deliveredSourceJarsAndArchives.length, shippedPayloadWithoutJava: true, packageIncludesChecked: true, unknownLicenses: 0}, null, 2));
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(`language-license-audit: ${error.stack ?? error.message}`); process.exitCode = 1; });
}
