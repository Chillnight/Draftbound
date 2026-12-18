// Packaged language resources (outside the ASAR) checked directly against the pinned
// language-resource-manifest.json and, additionally, against the source copies.
// Read-only: streaming hashes, no extraction, no process start. Since M5 the package carries no Java runtime, no LanguageTool and
// no bridge. The external resources comprise the two reviewed directories of offline notices.
import fs from 'node:fs/promises';
import path from 'node:path';
import { CHECK_STATUS, canonicalPackagePath, sha256File } from './release-package-checks.mjs';
import { offlineMapping, verifyOfflineNotices } from './offline-notices.mjs';

/**
 * Exact extraResources mapping. Corresponding-source archives and build recipes are delivered in
 * a separate release companion and must never be copied into the application resources.
 */
export const LANGUAGE_RESOURCE_MAPPINGS = Object.freeze([
  { kind: 'directory', from: 'resources/language/licenses', to: 'language/licenses', manifestGroup: 'language-license-notices', manifestPrefix: 'resources/language/licenses/' },
  { kind: 'directory', ...offlineMapping },
]);

/** Directories and files of the earlier language payload; none of them may appear in the package (M5). */
export const REMOVED_LANGUAGE_PAYLOAD = Object.freeze({
  directories: Object.freeze(['language/runtime', 'language/languagetool', 'language/bridge', 'language/java', 'language/upstream']),
  filePattern: /(?:^|\/)(?:java|javaw)\.exe$|\.jar$|DraftboundLtBridge/iu,
});

export const LANGUAGE_PACKAGE_PINS = Object.freeze({
  groups: { 'language-license-notices': { files: 24, bytes: 380138 } },
});

const HEX64 = /^[0-9a-f]{64}$/;
const capped = list => list.slice(0, 200);
const check = (id, name, status, details = {}) => ({ ...details, id, name, status, passed: status === CHECK_STATUS.PASSED });
const pass = (id, name, ok, details) => check(id, name, ok ? CHECK_STATUS.PASSED : CHECK_STATUS.FAILED, details);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Validate schema, product identity and every pinned record used below. Returns records by mapping.
 * Fail-closed on structure: duplicate fileGroups IDs, duplicate source-artifact records, negative or
 * unsafe sizes and wrongly typed containers are problems, never last-write-wins or a thrown error.
 */
export function validateLanguageManifest({ manifest, packageVersion, buildVersion, mappings = LANGUAGE_RESOURCE_MAPPINGS, pins = LANGUAGE_PACKAGE_PINS }) {
  const problems = [];
  const records = new Map();
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(manifest) || manifest.schemaVersion !== 1) return { passed: false, problems: ['unknown manifest schema'], records };
  const product = isObject(manifest.product) ? manifest.product : {};
  if (product.name !== 'Draftbound' || product.version !== packageVersion || product.buildVersion !== buildVersion) {
    problems.push(`product ${product.name}/${product.version}/${product.buildVersion} != Draftbound/${packageVersion}/${buildVersion}`);
  }
  const groups = new Map();
  if (!Array.isArray(manifest.fileGroups)) problems.push('fileGroups is not a list');
  else {
    for (const group of manifest.fileGroups) {
      if (!isObject(group) || typeof group.id !== 'string' || !group.id) { problems.push('fileGroups contains a record without a string id'); continue; }
      if (groups.has(group.id)) { problems.push(`duplicate fileGroups id ${group.id}`); continue; }
      if (!Array.isArray(group.files)) problems.push(`group ${group.id} files is not a list`);
      groups.set(group.id, group);
    }
  }
  const groupFiles = id => (Array.isArray(groups.get(id)?.files) ? groups.get(id).files : null);
  const validRecord = (record, prefix) => {
    if (!isObject(record) || typeof record.path !== 'string' || !record.path.startsWith(prefix)) return false;
    try { canonicalPackagePath(record.path); canonicalPackagePath(record.path.slice(prefix.length)); } catch { return false; }
    return Number.isSafeInteger(record.size) && record.size >= 0 && HEX64.test(record.sha256 ?? '');
  };
  const sourceArtifacts = isObject(manifest.sourceArtifacts) ? manifest.sourceArtifacts : null;
  const companion = isObject(sourceArtifacts?.separateSourceCompanion) ? sourceArtifacts.separateSourceCompanion : null;
  if (!companion) problems.push('sourceArtifacts.separateSourceCompanion is missing');
  else {
    if (companion.delivery !== 'separate-from-application-and-installer') problems.push('source companion delivery must be separate from the application and installer');
    if (!Array.isArray(companion.files) || companion.files.length === 0) problems.push('source companion files is missing or empty');
    else {
      const seen = new Set();
      for (const item of companion.files) {
        if (!isObject(item) || typeof item.path !== 'string' || typeof item.sourcePath !== 'string') {
          problems.push('source companion contains a record without path/sourcePath');
          continue;
        }
        try { canonicalPackagePath(item.path); canonicalPackagePath(item.sourcePath); }
        catch { problems.push(`source companion contains an unsafe path: ${item.path}`); continue; }
        if (item.sourceRoot !== undefined && (typeof item.sourceRoot !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/iu.test(item.sourceRoot))) problems.push(`source companion contains an invalid sourceRoot label: ${item.path}`);
        if (seen.has(item.path)) problems.push(`source companion has duplicate path ${item.path}`);
        seen.add(item.path);
        if (!Number.isSafeInteger(item.size) || item.size < 0 || !HEX64.test(item.sha256 ?? '') || item.packaged !== false) {
          problems.push(`source companion pin invalid or marked packaged: ${item.path}`);
        }
        if (/\.pdf$/iu.test(item.path)) problems.push(`PDFs are not permitted in the source companion: ${item.path}`);
      }
    }
  }
  for (const mapping of mappings) {
    if (mapping.manifestGroup) {
      const files = groupFiles(mapping.manifestGroup);
      if (!files || files.length === 0) { problems.push(`required group ${mapping.manifestGroup} missing or empty`); continue; }
      const invalid = files.filter(record => !validRecord(record, mapping.manifestPrefix)).map(record => String(record?.path));
      const relative = files.map(record => String(record?.path).slice(mapping.manifestPrefix.length));
      if (invalid.length) problems.push(`group ${mapping.manifestGroup} has ${invalid.length} invalid records: ${invalid.slice(0, 5).join(', ')}`);
      if (new Set(relative).size !== relative.length) problems.push(`group ${mapping.manifestGroup} has duplicate paths`);
      if (!invalid.length) records.set(mapping.to, files.map(record => ({ relative: record.path.slice(mapping.manifestPrefix.length), size: record.size, sha256: record.sha256 })));
    } else if (mapping.manifestSource) {
      const list = isObject(sourceArtifacts) ? sourceArtifacts[mapping.manifestSource] : null;
      if (!Array.isArray(list)) { problems.push(`sourceArtifacts.${mapping.manifestSource} is not a list`); continue; }
      const paths = list.map(item => (isObject(item) ? item.path : undefined));
      if (paths.some(value => typeof value !== 'string')) problems.push(`sourceArtifacts.${mapping.manifestSource} contains a record without a string path`);
      if (new Set(paths).size !== paths.length) problems.push(`sourceArtifacts.${mapping.manifestSource} has duplicate paths`);
      const matches = list.filter(item => isObject(item) && item.path === mapping.from);
      const [record] = matches;
      if (matches.length !== 1) problems.push(`source artifact pin for ${mapping.from} found ${matches.length} times`);
      else if (!Number.isSafeInteger(record.size) || record.size < 0 || !HEX64.test(record.sha256 ?? '') || record.packaged !== true) problems.push(`source artifact pin invalid: ${mapping.from}`);
      else records.set(mapping.to, [{ relative: null, size: record.size, sha256: record.sha256 }]);
    }
  }
  for (const [groupId, pin] of Object.entries(pins.groups)) {
    const files = groupFiles(groupId) ?? [];
    const bytes = files.reduce((total, record) => total + (Number.isSafeInteger(record?.size) ? record.size : 0), 0);
    if (files.length !== pin.files || bytes !== pin.bytes) problems.push(`group ${groupId} inventory ${files.length}/${bytes} != pinned ${pin.files}/${pin.bytes}`);
  }
  return { passed: problems.length === 0, problems, records };
}

/** The builder's extraResources must equal the mapping table exactly (order-insensitive). */
export function compareExtraResourceMappings(builderExtraResources, mappings = LANGUAGE_RESOURCE_MAPPINGS) {
  const key = item => `${item.from} -> ${item.to}`;
  const configured = new Set((builderExtraResources ?? []).map(key));
  const expected = new Set(mappings.map(key));
  const missing = [...expected].filter(item => !configured.has(item));
  const unexpected = [...configured].filter(item => !expected.has(item));
  return { passed: missing.length === 0 && unexpected.length === 0 && configured.size === (builderExtraResources ?? []).length, missing, unexpected };
}

async function statKind(file) {
  try { const stat = await fs.lstat(file); return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other'; }
  catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
}

export async function walkLanguageResourceFiles(base, fsApi = fs) {
  const result = [];
  async function visit(current, prefix) {
    for (const entry of await fsApi.readdir(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const entryPath = path.join(current, entry.name);
      const stat = await fsApi.lstat(entryPath);
      if (stat.isSymbolicLink()) throw Object.assign(new Error(`Unexpected resource entry: ${relative}`), { code: 'RESOURCE_UNEXPECTED_ENTRY' });
      if (stat.isDirectory()) await visit(entryPath, relative);
      else if (stat.isFile()) result.push(relative);
      else throw Object.assign(new Error(`Unexpected resource entry: ${relative}`), { code: 'RESOURCE_UNEXPECTED_ENTRY' });
    }
  }
  await visit(base, '');
  return result.sort();
}

const walkFiles = walkLanguageResourceFiles;

function createHasher() {
  const cache = new Map();
  return async file => {
    if (!cache.has(file)) cache.set(file, (async () => ({ size: (await fs.stat(file)).size, sha256: await sha256File(file) }))());
    return cache.get(file);
  };
}

/**
 * Returns { checks, requiredIds }. Missing package directory => package checks are not_run.
 * Every exception is converted into a failed check of the step that raised it.
 */
export async function verifyLanguagePackage({ root, packagedResourcesDir, manifest, builder, packageVersion, mappings = LANGUAGE_RESOURCE_MAPPINGS, pins = LANGUAGE_PACKAGE_PINS }) {
  const checks = [];
  const packageCheckIds = ['package-manifest-inventory', 'package-source-parity', 'package-pinned-counts', 'package-no-java-or-languagetool', 'package-source-archives-excluded'];
  const requiredIds = ['manifest-schema', 'manifest-source-companion', 'manifest-packaging-pin', 'extra-resource-mappings', ...packageCheckIds];

  const manifestResult = validateLanguageManifest({ manifest, packageVersion, buildVersion: builder?.buildVersion, mappings, pins });
  checks.push(pass('manifest-schema', 'Language manifest schema, product version/buildVersion and pinned inventory are valid', manifestResult.passed, { problems: manifestResult.problems }));
  const sourceCompanion = manifest?.sourceArtifacts?.separateSourceCompanion;
  const sourceCompanionOk = sourceCompanion?.delivery === 'separate-from-application-and-installer'
    && Array.isArray(sourceCompanion.files) && sourceCompanion.files.length > 0
    && sourceCompanion.files.every(item => isPlainObject(item) && item.packaged === false && Number.isSafeInteger(item.size)
      && item.size >= 0 && HEX64.test(item.sha256 ?? '') && typeof item.path === 'string' && typeof item.sourcePath === 'string');
  checks.push(pass('manifest-source-companion', 'Corresponding sources are pinned for separate delivery and marked excluded from the installer', sourceCompanionOk, {
    delivery: sourceCompanion?.delivery ?? null,
    files: Array.isArray(sourceCompanion?.files) ? sourceCompanion.files.length : 0,
    packagedFlags: Array.isArray(sourceCompanion?.files) ? [...new Set(sourceCompanion.files.map(item => item?.packaged))] : [],
  }));

  const packagingPin = manifest?.packaging;
  const pinMatches = Array.isArray(packagingPin?.files) && JSON.stringify(packagingPin.files) === JSON.stringify(builder?.files ?? null)
    && compareExtraResourceMappings(packagingPin?.extraResources, builder?.extraResources ?? []).passed;
  checks.push(pass('manifest-packaging-pin', 'Manifest packaging pin equals electron-builder.yml files and extraResources', pinMatches, {
    note: pinMatches ? undefined : 'Expected after an electron-builder.yml change until the manifest is regenerated by a reviewed license run; do not edit the manifest to match.',
    missingFromPin: (builder?.files ?? []).filter(item => !(packagingPin?.files ?? []).includes(item)),
    onlyInPin: (packagingPin?.files ?? []).filter(item => !(builder?.files ?? []).includes(item)),
  }));

  try {
    const comparison = compareExtraResourceMappings(builder?.extraResources, mappings);
    const kindMismatches = [];
    for (const mapping of mappings) {
      const kind = await statKind(path.join(root, ...mapping.from.split('/')));
      if (kind !== mapping.kind) kindMismatches.push({ from: mapping.from, expected: mapping.kind, actual: kind });
    }
    checks.push(pass('extra-resource-mappings', 'electron-builder extraResources equal the explicit directory/file mapping and source kinds match',
      comparison.passed && kindMismatches.length === 0, { ...comparison, kindMismatches }));
  } catch (error) {
    checks.push(pass('extra-resource-mappings', 'electron-builder extraResources equal the explicit directory/file mapping and source kinds match', false, { error: error.message }));
  }

  const packagedRoot = packagedResourcesDir ? path.join(packagedResourcesDir, 'language') : null;
  if (!packagedRoot || await statKind(packagedRoot) !== 'directory') {
    for (const id of packageCheckIds) checks.push(check(id, id, CHECK_STATUS.NOT_RUN, { reason: 'Packaged resources/language unavailable (no final package).' }));
    return { checks, requiredIds };
  }

  const hash = createHasher();
  const packagedPath = relative => path.join(packagedResourcesDir, ...relative.split('/'));

  // 1. Package directly against manifest bytes/sizes/file sets.
  try {
    if (!manifestResult.passed) throw new Error('Manifest invalid; package cannot be compared with it.');
    const missing = [], unexpected = [], mismatched = [];
    for (const mapping of mappings.filter(item => manifestResult.records.has(item.to))) {
      const expected = manifestResult.records.get(mapping.to);
      if (mapping.kind === 'directory') {
        const kind = await statKind(packagedPath(mapping.to));
        const actual = kind === 'directory' ? await walkFiles(packagedPath(mapping.to)) : [];
        if (kind !== 'directory') missing.push(`${mapping.to}/`);
        const expectedNames = new Set(expected.map(record => record.relative));
        for (const name of actual) if (!expectedNames.has(name)) unexpected.push(`${mapping.to}/${name}`);
        const actualNames = new Set(actual);
        for (const record of expected) {
          const target = `${mapping.to}/${record.relative}`;
          if (!actualNames.has(record.relative)) { if (kind === 'directory') missing.push(target); continue; }
          const measured = await hash(packagedPath(target));
          if (measured.size !== record.size || measured.sha256 !== record.sha256) mismatched.push(target);
        }
      } else {
        const [record] = expected;
        if (await statKind(packagedPath(mapping.to)) !== 'file') { missing.push(mapping.to); continue; }
        const measured = await hash(packagedPath(mapping.to));
        if (measured.size !== record.size || measured.sha256 !== record.sha256) mismatched.push(mapping.to);
      }
    }
    checks.push(pass('package-manifest-inventory', 'Packaged license notices match manifest file sets, sizes and SHA-256',
      !missing.length && !unexpected.length && !mismatched.length,
      { missing: capped(missing), unexpected: capped(unexpected), mismatched: capped(mismatched), counts: { missing: missing.length, unexpected: unexpected.length, mismatched: mismatched.length } }));
  } catch (error) {
    checks.push(pass('package-manifest-inventory', 'Packaged license notices match manifest file sets, sizes and SHA-256', false, { error: error.message }));
  }

  // 2. Package against the source copies (previous behaviour, kept as an additional signal).
  try {
    const failures = [];
    if (mappings.some(mapping => mapping.to === offlineMapping.to)) {
      await verifyOfflineNotices({ projectRoot: root, packagedResourcesDir });
    }
    let files = 0, bytes = 0;
    for (const mapping of mappings) {
      try {
        const source = path.join(root, ...mapping.from.split('/')), target = packagedPath(mapping.to);
        const names = mapping.kind === 'directory' ? await walkFiles(source) : [null];
        if (mapping.kind === 'directory') {
          const targetNames = await statKind(target) === 'directory' ? await walkFiles(target) : null;
          if (JSON.stringify(targetNames) !== JSON.stringify(names)) failures.push({ source: mapping.from, code: 'RESOURCE_FILE_SET_MISMATCH' });
        }
        for (const name of names) {
          const from = name ? path.join(source, ...name.split('/')) : source, to = name ? path.join(target, ...name.split('/')) : target;
          if (await statKind(to) !== 'file') { failures.push({ source: name ? `${mapping.from}/${name}` : mapping.from, code: 'RESOURCE_MISSING' }); continue; }
          const [a, b] = [await hash(from), await hash(to)];
          if (a.size !== b.size || a.sha256 !== b.sha256) failures.push({ source: name ? `${mapping.from}/${name}` : mapping.from, code: 'RESOURCE_HASH_MISMATCH' });
          files++; bytes += a.size;
        }
      } catch (error) {
        failures.push({ source: mapping.from, code: error.code ?? error.name, message: error.message });
      }
    }
    checks.push(pass('package-source-parity', 'Every extraResources mapping is byte-identical to its source', failures.length === 0 && files > 0, { files, bytes, failures: capped(failures),
      parityOnlyWithoutManifestPin: mappings.filter(item => item.kind === 'file' && !item.manifestSource).map(item => item.from) }));
  } catch (error) {
    checks.push(pass('package-source-parity', 'Every extraResources mapping is byte-identical to its source', false, { error: error.message }));
  }

  // 3. Pinned counts of the packaged trees themselves.
  try {
    const results = [];
    for (const [groupId, pin] of Object.entries(pins.groups)) {
      const mapping = mappings.find(item => item.manifestGroup === groupId);
      const names = await statKind(packagedPath(mapping.to)) === 'directory' ? await walkFiles(packagedPath(mapping.to)) : [];
      let total = 0;
      for (const name of names) total += (await fs.stat(packagedPath(`${mapping.to}/${name}`))).size;
      results.push({ target: mapping.to, files: names.length, bytes: total, pinned: pin, passed: names.length === pin.files && total === pin.bytes });
    }
    checks.push(pass('package-pinned-counts', 'Packaged license notice tree has the pinned file count and byte total', results.length > 0 && results.every(item => item.passed), { results }));
  } catch (error) {
    checks.push(pass('package-pinned-counts', 'Packaged license notice tree has the pinned file count and byte total', false, { error: error.message }));
  }

  // 4. M5: no Java runtime, no LanguageTool, no bridge anywhere in the packaged language resources.
  try {
    const files = await walkFiles(packagedRoot);
    const present = [];
    for (const directory of REMOVED_LANGUAGE_PAYLOAD.directories) if (await statKind(packagedPath(directory)) !== 'missing') present.push(directory);
    const stray = files.filter(relative => REMOVED_LANGUAGE_PAYLOAD.filePattern.test(relative));
    checks.push(pass('package-no-java-or-languagetool', 'Installed language resources contain no Java runtime, no LanguageTool and no bridge', present.length === 0 && stray.length === 0,
      { directories: present, files: capped(stray) }));
  } catch (error) {
    checks.push(pass('package-no-java-or-languagetool', 'Installed language resources contain no Java runtime, no LanguageTool and no bridge', false, { error: error.message }));
  }

  // The package must not contain source archives, QA PDFs, build
  // evidence, or a source-only resource subtree. This scans the complete language resource tree,
  // including paths that are not part of an allowed extraResources mapping.
  try {
    const files = await walkFiles(packagedRoot);
    const forbidden = files.filter(relative => /(?:^|\/)(?:source-jars|source-runtime|source-archives|build-evidence|sources)(?:\/|$)/iu.test(relative)
      || /\.(?:pdf|zip|tar|tgz|tar\.gz|tar\.xz|tar\.bz2)$/iu.test(relative)
      || /-sources?\.jar$/iu.test(relative));
    checks.push(pass('package-source-archives-excluded', 'Installed language resources contain no source archives, PDFs, source trees, or build evidence', forbidden.length === 0,
      { forbidden: capped(forbidden), count: forbidden.length }));
  } catch (error) {
    checks.push(pass('package-source-archives-excluded', 'Installed language resources contain no source archives, PDFs, source trees, or build evidence', false, { error: error.message }));
  }
  return { checks, requiredIds };
}
