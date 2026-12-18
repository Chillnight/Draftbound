// M5 (LanguageTool-Ausbau): im Produkt ist kein Prozess- und kein Java-Start mehr erreichbar. Geprüft wird der Quellbaum des
// Produkts (nicht Tests, Skripte und Werkzeuge), die Paketliste und die Antworten der Sprach-Utility.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCT_DIRECTORIES = ['desktop', 'public', 'language-engine'];
const GENERATED_DATA = /(?:person-names-data|hyphen-de-1996|lexicon-runtime)\.mjs$/u;
const GRAMMAR_WASM = path.join(root, 'language-engine', 'orthos-grammar', 'core', 'dist', 'orthos_grammar_core.wasm');
const FORBIDDEN = [
  /java\.exe/u,
  /JavaSupervisor/u,
  /DraftboundLtBridge/u,
  /javaExecutable/u,
  /DRAFTBOUND_GRAMMAR_ENGINE/u,
  /DRAFTBOUND_LT_LANGUAGE/u,
];

function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'target', 'dist', 'vendor'].includes(entry.name)) continue;
      yield* sourceFiles(file);
    } else if (/\.(?:mjs|js|cjs)$/u.test(entry.name) && !GENERATED_DATA.test(entry.name)) yield file;
  }
}

// Root modules that the package ships: the top-level .mjs/.cjs entries of the electron-builder file list.
const shippedRootModules = () =>
  readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
    .split(/\r?\n/u)
    .map((line) => /^\s+-\s+"?([\w.-]+\.(?:mjs|cjs))"?\s*$/u.exec(line)?.[1])
    .filter(Boolean)
    .map((name) => path.join(root, name));

test('Produktquellen enthalten weder Java noch den Grammatik-Umschalter', () => {
  const files = [
    ...PRODUCT_DIRECTORIES.flatMap((directory) => [...sourceFiles(path.join(root, directory))]),
    ...shippedRootModules(),
  ];
  assert.ok(files.length > 150, 'der Quellbaum wurde gelesen');
  const hits = [];
  for (const file of files) {
    if (statSync(file).size > 3_000_000) continue;
    const text = readFileSync(file, 'utf8');
    for (const pattern of FORBIDDEN) if (pattern.test(text)) hits.push(`${path.relative(root, file)}: ${pattern}`);
  }
  assert.deepEqual(hits, []);
});

test('Windows process access is limited to the registry and verified interactive updates', () => {
  const files = [
    ...PRODUCT_DIRECTORIES.flatMap((directory) => [...sourceFiles(path.join(root, directory))]),
    ...shippedRootModules(),
  ];
  const references = [];
  for (const file of files) {
    if (statSync(file).size > 3_000_000) continue;
    const text = readFileSync(file, 'utf8');
    if (/\bchild_process\b/u.test(text)) references.push(path.relative(root, file));
  }
  assert.deepEqual(references.sort(), ['desktop/installation-path.mjs', 'desktop/update-launch.mjs'].map(file => path.normalize(file)));

  const launcher = readFileSync(path.join(root, 'desktop', 'update-launch.mjs'), 'utf8');
  assert.match(launcher, /import \{ execFile, spawn \} from 'node:child_process'/u);
  assert.match(launcher, /spawnProcess\(executable, \[\],/u);
  assert.match(launcher, /Get-AuthenticodeSignature -LiteralPath/u);
  assert.match(launcher, /shell: false/u);
  assert.doesNotMatch(launcher, /shell:\s*true|--updated|--force-run|['"]\/S['"]|\beval\(/u);
  assert.equal((launcher.match(/\brunFile\(/gu) || []).length, 1);
  assert.equal((launcher.match(/\bspawnProcess\(/gu) || []).length, 1);

  const registryReader = readFileSync(path.join(root, 'desktop', 'installation-path.mjs'), 'utf8');
  assert.match(registryReader, /import\s+\{\s*execFile\s*\}\s+from\s+['"]node:child_process['"]/u);
  assert.equal((registryReader.match(/\bchild_process\b/gu) || []).length, 1);
  const processCalls = [...registryReader.matchAll(/\b(?:exec|execSync|spawn|spawnSync|fork|execFile|execFileSync|execFileAsync)\s*\(/gu)];
  assert.deepEqual(processCalls.map(([call]) => call.replace(/\s+/gu, '')), ['execFileAsync(']);
  assert.match(registryReader, /const\s+executable\s*=\s*path\.win32\.join\(process\.env\.SystemRoot\s*\|\|\s*'C:\\\\Windows'/u);
  assert.match(registryReader, /const\s+name\s*=\s*hive\s*===\s*'HKCU'\s*\?\s*'CurrentUser'\s*:\s*'LocalMachine'/u);
  assert.match(registryReader, /execFileAsync\(executable,\s*\[\s*'-NoLogo',\s*'-NoProfile',\s*'-NonInteractive',\s*'-Command',\s*script,?\s*\]/u);
  assert.match(registryReader, /windowsHide:\s*true/u);
  assert.match(registryReader, /timeout:\s*8000/u);
  assert.match(registryReader, /maxBuffer:\s*16\s*\*\s*1024/u);
  assert.doesNotMatch(registryReader, /\bshell\s*:\s*true/u);
  assert.match(registryReader, /OpenSubKey\('"\s*\+\s*registryKey\s*\+\s*"'\)/u);
});

test('die Java-Module, die Brücke und die Installer-Probe sind entfernt', () => {
  for (const removed of [
    'language-service',
    'desktop/java-discovery.mjs',
    'desktop/installer-language.cjs',
    'desktop/installer-language.nsh',
    'language-engine/providers/language-tool.mjs',
    'language-engine/orthos-grammar/mode.mjs',
  ])
    assert.equal(existsSync(path.join(root, removed)), false, `${removed} darf nicht mehr existieren`);
});

test('Paketliste liefert weder Java noch LanguageTool noch die Brücke aus', () => {
  const builder = readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  assert.doesNotMatch(builder, /language\/(?:runtime|languagetool|bridge)/u);
  assert.doesNotMatch(builder, /language-service|installer-language/u);
  assert.equal(existsSync(path.join(root, 'resources/language/java')), false);
  assert.equal(existsSync(path.join(root, 'resources/language/runtime')), false);
  assert.equal(existsSync(path.join(root, 'resources/language/languagetool')), false);
});

test('die Sprach-Utility meldet keinen Java-Zustand und keinen LanguageTool-Stand', async (t) => {
  const worker = new Worker(pathToFileURL(path.join(root, 'desktop', 'language-utility.mjs')), {
    type: 'module',
    // Alte Startkonfigurationen mit runtimeMode und java werden ausdrücklich ignoriert (benannte Liste veralteter Schlüssel).
    workerData: { config: { runtimeMode: 'bundled', java: { javaExecutable: 'nicht-vorhanden' }, systemJava: 'x', fallbackAllowed: true } },
  });
  t.after(() => worker.terminate());
  const ready = await new Promise((resolve, reject) => {
    worker.on('message', (message) => message?.type === 'ready' && resolve(message));
    worker.once('error', reject);
  });
  assert.equal('languageToolRevision' in ready.metadata, false);
  const call = (operation, payload = {}) =>
    new Promise((resolve, reject) => {
      const id = randomUUID();
      const onMessage = (message) => {
        if (message?.id !== id || message.type === 'progress') return;
        worker.off('message', onMessage);
        if (message.type === 'result') resolve(message.result);
        else reject(Object.assign(new Error(message.code), { code: message.code }));
      };
      worker.on('message', onMessage);
      worker.postMessage({ protocol: 1, type: 'request', id, operation, payload });
    });
  const status = await call('status');
  for (const key of ['java', 'runtimeSource', 'runtimeFailure', 'languageToolRevision'])
    assert.equal(key in status, false, `status.${key}`);
  const health = await call('health');
  for (const key of ['java', 'runtimeSource']) assert.equal(key in health, false, `health.${key}`);
  if (existsSync(GRAMMAR_WASM)) {
    assert.equal(health.available, true);
    assert.equal(health.grammar.status, 'ok');
  } else {
    assert.equal(health.available, false);
    assert.equal(health.grammar.status, 'unavailable');
    assert.equal(health.grammar.reason, 'wasm-datei');
  }
});
