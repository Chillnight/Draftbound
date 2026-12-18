// Build-run recorder, payload measurement, builder observers and the receipt build wrapper.
// Fakes: a fake 7za (real child Node process), an injected EventEmitter child, and fake builder
// classes that follow the app-builder-lib 26.15.3 call order. No real build, NSIS, 7za, Electron,
// Java or installer is started; release/0.3.2 of the real project is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateBuildRunReceipt } from '../scripts/release-build-receipt-check.mjs';
import { sha, makeTempDir, writeFakeSevenZip, writeProjectFixture, createFakeDeps, FakePackager, FakePlatformPackager, FakeNsisTarget, FakeAppPackageHelper } from './release-build-receipt-fakes.mjs';

const require = createRequire(import.meta.url);
const receiptModule = require('../scripts/release-build-receipt.cjs');
const releaseVersions = require('../release-version.cjs');
const { buildWithReceipt, createRepoEnvLoader } = require('../scripts/build-windows.cjs');
const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STANDARD_ARGS = { _: [], win: ['nsis', 'portable'], w: ['nsis', 'portable'], windows: ['nsis', 'portable'], x64: true, $0: 'build-windows.cjs' };
const exists = file => fs.stat(file).then(() => true, () => false);

async function tempDir(t, prefix) {
  const dir = await makeTempDir(prefix);
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function fakeSevenZip(t, mode = 'ok', extraEnv = {}) {
  return writeFakeSevenZip(await tempDir(t, 'draftbound-fake7z-'), mode, extraEnv);
}
async function projectFixture(t, options) {
  const root = await writeProjectFixture(await tempDir(t, 'draftbound-receipt-project-'), options);
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  await writeInstallerVersion(root, metadata);
  return root;
}
async function writeInstallerVersion(root, metadata) {
  const releaseVersion = releaseVersions.releaseVersion(metadata);
  const windowsBuildVersion = releaseVersions.windowsBuildVersion(metadata);
  const file = path.join(root, 'desktop', 'installer-version.nsh');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file,
    `# Generated release metadata; keep aligned with package.json and electron-builder.yml.\n!define DB_RELEASE_VERSION "${releaseVersion}"\n!define DB_WINDOWS_BUILD_VERSION "${windowsBuildVersion}"\n`);
}

// --- payload measurement with a real (fake) 7za child ---------------------------------------------
async function payloadFixture(t) {
  const dir = await tempDir(t, 'draftbound-payload-');
  const payloadPath = path.join(dir, 'Draftbound-0.3.2-x64.nsis.7z');
  await fs.writeFile(payloadPath, 'payload-bytes');
  await fs.writeFile(`${payloadPath}.member`, 'asar-bytes-inside-payload');
  return { dir, payloadPath };
}

test('payload measurement streams the archive and exactly one embedded app.asar, without a shell', async t => {
  const { dir, payloadPath } = await payloadFixture(t);
  const log = path.join(dir, 'args.log');
  const result = await receiptModule.measurePayloadArchive({ payloadPath, sevenZip: await fakeSevenZip(t, 'ok', { FAKE7Z_ARGS_LOG: log }), timeoutMs: 10_000 });
  assert.deepEqual(result, { bytes: 13, sha256: sha('sha256', 'payload-bytes'), sha512: sha('sha512', 'payload-bytes'),
    appAsar: { member: 'resources\\app.asar', bytes: 25, sha256: sha('sha256', 'asar-bytes-inside-payload') } });
  const calls = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls, [
    ['l', '-slt', '-ba', '-r-', '-sccUTF-8', payloadPath, 'resources\\app.asar'],
    ['e', '-so', '-r-', '-y', '-bso0', '-bsp0', payloadPath, 'resources\\app.asar'],
  ]);
});

test('missing/duplicate/wrong member, empty stream, size mismatch, exit code and stderr all fail', async t => {
  const { payloadPath } = await payloadFixture(t);
  const expectations = { missing: /MEMBER_NOT_UNIQUE/, two: /MEMBER_NOT_UNIQUE/, wrongmember: /MEMBER_NOT_UNIQUE/, empty: /EMPTY_STREAM/,
    size: /SIZE_MISMATCH/, exit2: /RECEIPT_7ZIP_EXIT_2/, stderr: /RECEIPT_7ZIP_STDERR/ };
  for (const [mode, pattern] of Object.entries(expectations)) {
    await assert.rejects(receiptModule.measurePayloadArchive({ payloadPath, sevenZip: await fakeSevenZip(t, mode), timeoutMs: 10_000 }), pattern, mode);
  }
  await assert.rejects(receiptModule.measurePayloadArchive({ payloadPath: path.join(path.dirname(payloadPath), 'missing.7z'), sevenZip: await fakeSevenZip(t), timeoutMs: 10_000 }), /ENOENT/);
});

test('a hanging real child times out, its exit is observed and the process is gone', async t => {
  const { payloadPath } = await payloadFixture(t);
  const started = Date.now();
  let error;
  await assert.rejects(receiptModule.measurePayloadArchive({ payloadPath, sevenZip: await fakeSevenZip(t, 'hang'), timeoutMs: 400, settleMs: 5_000 }),
    caught => { error = caught; return caught.code === 'RECEIPT_7ZIP_TIMEOUT'; });
  assert.ok(Date.now() - started < 10_000);
  assert.equal(error.childExit, 'observed');
  assert.equal(error.killResult, true);
  assert.ok(Number.isInteger(error.pid));
  assert.throws(() => process.kill(error.pid, 0), caught => caught.code === 'ESRCH');
});

test('builder Base64 SHA-512 is decoded strictly', () => {
  const hex = sha('sha512', 'x');
  assert.equal(receiptModule.decodeBuilderSha512(Buffer.from(hex, 'hex').toString('base64')), hex);
  for (const bad of [undefined, '', 'abc', hex, Buffer.alloc(32).toString('base64')]) assert.throws(() => receiptModule.decodeBuilderSha512(bad), /RECEIPT_BUILDER_SHA512_INVALID/);
});

// --- H4: bounded settlement with an injected child ------------------------------------------------
function fakeChild({ pid = 4242, kill = () => true } = {}) {
  const child = new EventEmitter();
  Object.assign(child, { pid, stdout: new PassThrough(), stderr: new PassThrough(), killCalls: 0 });
  child.kill = (...args) => { child.killCalls++; return kill(child, ...args); };
  return child;
}
const run7z = (child, extra = {}) => receiptModule.runSevenZip({ file: 'fake-7za', args: ['l'], timeoutMs: 60, settleMs: 120, onStdout: () => {}, spawnImpl: () => child, ...extra });

test('H4: timeout with kill returning false and no close returns within the bound as unknown', async () => {
  const child = fakeChild({ kill: () => false });
  const started = Date.now();
  await assert.rejects(run7z(child), error => error.code === 'RECEIPT_7ZIP_TIMEOUT' && error.childExit === 'unknown' && error.killResult === false && error.pid === 4242);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(child.killCalls, 1);
});

test('H4: kill throwing is recorded, the child state stays unknown', async () => {
  const child = fakeChild({ kill: () => { throw new Error('access denied'); } });
  await assert.rejects(run7z(child), error => error.childExit === 'unknown' && /threw: access denied/.test(error.killResult));
});

test('H4: delayed close inside the settle window is an observed exit', async () => {
  const child = fakeChild({ kill: c => { setTimeout(() => c.emit('close', null, 'SIGTERM'), 30); return true; } });
  await assert.rejects(run7z(child), error => error.code === 'RECEIPT_7ZIP_TIMEOUT' && error.childExit === 'observed' && error.exitSignal === 'SIGTERM');
});

test('H4: an onStdout exception stops only this child and waits for its exit', async () => {
  const child = fakeChild({ kill: c => { setTimeout(() => c.emit('close', 1, null), 20); return true; } });
  const promise = run7z(child, { timeoutMs: 5_000, onStdout: () => { throw Object.assign(new Error('LISTING_TOO_LARGE'), { code: 'X_LISTING' }); } });
  child.stdout.write('data');
  await assert.rejects(promise, error => error.code === 'X_LISTING' && error.childExit === 'observed' && error.exitCode === 1);
  assert.equal(child.killCalls, 1);
});

test('H4: spawn failures are not-started; pipe errors stop the child', async () => {
  await assert.rejects(run7z(null, { spawnImpl: () => { throw new Error('EACCES'); } }), error => error.code === 'RECEIPT_7ZIP_SPAWN_FAILED' && error.childExit === 'not-started');
  const unstarted = fakeChild({ pid: null });
  const first = run7z(unstarted, { timeoutMs: 5_000 });
  unstarted.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
  await assert.rejects(first, error => error.code === 'RECEIPT_7ZIP_SPAWN_FAILED' && error.childExit === 'not-started');
  const piped = fakeChild({ kill: c => { setTimeout(() => c.emit('close', null, 'SIGTERM'), 10); return true; } });
  const second = run7z(piped, { timeoutMs: 5_000 });
  piped.stdout.emit('error', new Error('EPIPE'));
  await assert.rejects(second, error => error.code === 'RECEIPT_7ZIP_PIPE_FAILED' && error.childExit === 'observed');
});

test('H4: late close/error/stdout events after settlement are ignored and listeners are removed once', async () => {
  const child = fakeChild({ kill: () => false });
  let stdoutCalls = 0;
  await assert.rejects(run7z(child, { onStdout: () => { stdoutCalls++; } }), /RECEIPT_7ZIP_TIMEOUT/);
  assert.equal(child.listenerCount('close'), 0);
  assert.equal(child.listenerCount('error'), 1, 'only the late-error guard remains');
  assert.equal(child.stdout.listenerCount('data'), 0);
  child.emit('close', 0, null);
  child.emit('error', new Error('late error'));
  child.stdout.emit('error', new Error('late pipe error'));
  child.stderr.emit('error', new Error('late pipe error'));
  child.stdout.write('late data');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stdoutCalls, 0);
});

test('H4: the successful streaming path is unchanged (exit observed, exact bytes)', async () => {
  const child = fakeChild();
  const chunks = [];
  const promise = run7z(child, { timeoutMs: 5_000, onStdout: chunk => chunks.push(String(chunk)) });
  child.stdout.write('abc');
  await new Promise(resolve => setImmediate(resolve));
  child.emit('close', 0, null);
  assert.deepEqual(await promise, { pid: 4242, childExit: 'observed', exitCode: 0 });
  assert.deepEqual(chunks, ['abc']);
});

test('H4: falsy values thrown by the stdout callback remain bounded failures', async () => {
  for (const thrownValue of [null, undefined, 0, false]) {
    const child = fakeChild({ kill: c => { setTimeout(() => c.emit('close', null, 'SIGTERM'), 10); return true; } });
    const promise = run7z(child, { timeoutMs: 5_000, onStdout: () => { throw thrownValue; } });
    child.stdout.write('data');
    await assert.rejects(promise, error => error.code === 'RECEIPT_7ZIP_CALLBACK_FAILED'
      && Object.is(error.thrownValue, thrownValue) && error.childExit === 'observed', String(thrownValue));
    assert.equal(child.killCalls, 1, String(thrownValue));
  }
});

// --- fake builds through buildWithReceipt ------------------------------------------------------------
async function runFakeBuild(t, scenario = {}, { args = STANDARD_ARGS, root: givenRoot, yml } = {}) {
  const root = givenRoot ?? await projectFixture(t, { yml });
  const sevenZip = await fakeSevenZip(t, scenario.sevenZipMode ?? 'ok');
  const deps = createFakeDeps({ root, sevenZip, scenario });
  let result, error;
  try { result = await buildWithReceipt(args, deps); } catch (caught) { error = caught; }
  const receiptFiles = await fs.readdir(deps.receiptDir).catch(() => []);
  return { root, ...deps, result, error, receiptFiles };
}

async function measuredFor(run) {
  const hash = async file => { const bytes = await fs.readFile(file); return { sha256: sha('sha256', bytes), bytes: bytes.length }; };
  const measured = { outputDirectory: 'release/0.3.2', artifacts: {} };
  for (const [key, file] of Object.entries(receiptModule.SOURCE_FILES)) measured[key] = (await hash(path.join(run.root, file))).sha256;
  const asar = await hash(path.join(run.appOutDir, 'resources', 'app.asar'));
  Object.assign(measured, { appAsarSha256: asar.sha256, appAsarBytes: asar.bytes });
  for (const name of ['Draftbound-0.3.2-Setup.exe', 'Draftbound-0.3.2-Windows.exe']) measured.artifacts[name] = await hash(path.join(run.outDir, name));
  return measured;
}

test('valid fake build: pinned inputs forwarded, shared cached payload re-measured at both compilations, receipt accepted', async t => {
  const run = await runFakeBuild(t);
  assert.equal(run.error, undefined, run.error?.problems?.join(' | ') ?? run.error?.message);
  assert.deepEqual(run.result, ['artifacts']);
  const forwarded = run.calls[0];
  assert.equal(forwarded.normalized, true);
  assert.ok(receiptModule.samePath(forwarded.projectDir, run.root));
  assert.ok(receiptModule.samePath(forwarded.config, path.join(run.root, 'electron-builder.yml')));
  assert.deepEqual(Object.keys(forwarded).sort(), ['_', 'config', 'normalized', 'projectDir', 'win', 'x64']);
  const receiptName = run.receiptFiles.find(name => name.startsWith('draftbound-build-receipt-'));
  const buildId = receiptName.slice('draftbound-build-receipt-'.length, -'.json'.length);
  assert.ok(run.receiptFiles.includes(`draftbound-build-${buildId}.running.json`));
  assert.ok(!run.receiptFiles.includes('build.lock'), 'own lock released after success');
  assert.equal(run.scenario.helper.buildCount, 1, 'payload built once, second target used the cache');
  const receipt = JSON.parse(await fs.readFile(path.join(run.receiptDir, receiptName), 'utf8'));
  assert.deepEqual(receipt.consumptions, [{ target: 'nsis', arch: 'x64', payloadId: 'x64-1' }, { target: 'portable', arch: 'x64', payloadId: 'x64-1' }]);
  assert.equal(receipt.builder.helperCompilations, 1);
  assert.deepEqual(receipt.builder.ignoredArtifacts, [{ target: 'nsis', file: 'Draftbound-0.3.2-Setup.exe.blockmap' }]);
  const expected = { buildId, fileName: receiptName, version: '0.3.2', outputDirectory: 'release/0.3.2',
    targets: [{ target: 'nsis', arch: 'x64', file: 'Draftbound-0.3.2-Setup.exe' }, { target: 'portable', arch: 'x64', file: 'Draftbound-0.3.2-Windows.exe' }] };
  const evaluation = evaluateBuildRunReceipt({ receipt, expected, measured: await measuredFor(run) });
  assert.equal(evaluation.status, 'passed', JSON.stringify(evaluation.categories));
  assert.equal(FakeNsisTarget.prototype[receiptModule.OBSERVERS], undefined);
  assert.equal(FakeAppPackageHelper.prototype[receiptModule.OBSERVERS], undefined);
});

async function expectIncomplete(t, scenario, pattern, options) {
  const run = await runFakeBuild(t, scenario, options);
  assert.ok(run.error, 'build must not report success');
  assert.ok(!run.receiptFiles.some(name => name.startsWith('draftbound-build-receipt-')), 'no complete receipt');
  assert.ok(!run.receiptFiles.includes('build.lock'), 'own lock released after failure');
  const failed = run.receiptFiles.find(name => name.endsWith('.failed.json'));
  assert.ok(failed, 'diagnostic failed file');
  const diagnostic = JSON.parse(await fs.readFile(path.join(run.receiptDir, failed), 'utf8'));
  assert.equal(diagnostic.state, 'failed');
  assert.match([diagnostic.error, ...diagnostic.problems, ...diagnostic.observations.errors.map(item => item.message)].join(' | '), pattern);
  return run;
}

test('a missing artifact event, a failed build and a cancelled build never produce a complete receipt', async t => {
  await expectIncomplete(t, { skipEventFor: 'portable' }, /portable\/x64: missing artifact event/);
  await expectIncomplete(t, { failIn: 'portable' }, /makensis failed/);
  await expectIncomplete(t, { cancelBefore: 'portable' }, /build was cancelled/);
});

test('afterPack/embedded ASAR mismatch, source change, artifact replaced after its event and a forged builder hash fail', async t => {
  await expectIncomplete(t, { embeddedAsar: 'different-asar' }, /embedded app.asar differs from the afterPack app.asar/);
  await expectIncomplete(t, { changeAsarAfterPack: true }, /win-unpacked app.asar changed after afterPack/);
  await expectIncomplete(t, { changeSourceDuringBuild: true }, /source changed during build: package.json/);
  await expectIncomplete(t, { replaceAfterEvent: 'nsis' }, /nsis\/x64: artifact changed after its completion event/);
  await expectIncomplete(t, { builderSha512: createHash('sha512').update('other').digest('base64') }, /RECEIPT_BUILDER_SHA512_MISMATCH/);
  await expectIncomplete(t, { builderSha512: 'not-base64' }, /RECEIPT_BUILDER_SHA512_INVALID/);
  await expectIncomplete(t, { sevenZipMode: 'empty' }, /EMPTY_STREAM/);
});

// --- H3: payload re-measured at the compilation edge -------------------------------------------------
test('H3: payload replaced after the first measurement but before a consumer compiles is caught at that compilation', async t => {
  const run = await expectIncomplete(t, { replacePayloadBeforeCompile: 'portable' }, /RECEIPT_PAYLOAD_CHANGED_BEFORE_COMPILATION/);
  assert.equal(run.error.code, 'RECEIPT_PAYLOAD_COMPILATION_CHECK_FAILED');
  assert.ok(await exists(path.join(run.outDir, 'Draftbound-0.3.2-Setup.exe')), 'the first consumer compiled with the measured payload');
  assert.ok(!(await exists(path.join(run.outDir, 'Draftbound-0.3.2-Windows.exe'))), 'the second consumer never compiled the replaced payload');
});

test('H3: payload replaced during makensis or deleted before it fails the after/before check', async t => {
  await expectIncomplete(t, { replacePayloadDuringCompile: 'nsis' }, /RECEIPT_PAYLOAD_CHANGED_AFTER_COMPILATION/);
  await expectIncomplete(t, { deletePayloadBeforeCompile: 'nsis' }, /ENOENT/);
});

test('H3: a foreign or orphaned build lock blocks before any build step and is left untouched', async t => {
  for (const owner of ['{"token":"foreign","pid":1}', null]) {
    const root = await projectFixture(t);
    const sevenZip = await fakeSevenZip(t);
    const deps = createFakeDeps({ root, sevenZip });
    const lockPath = path.join(deps.receiptDir, 'build.lock');
    await fs.mkdir(lockPath, { recursive: true });
    if (owner) await fs.writeFile(path.join(lockPath, 'owner.json'), owner);
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_LOCKED' && error.holder === owner);
    assert.deepEqual(deps.calls, [], 'build never started');
    assert.deepEqual((await fs.readdir(deps.receiptDir)).sort(), ['build.lock']);
    assert.deepEqual(await fs.readdir(lockPath), owner ? ['owner.json'] : []);
    assert.ok(!(await exists(deps.outDir)));
  }
});

test('H3: a changed lock owner token is never removed and is reported', async t => {
  const root = await projectFixture(t);
  const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
  const build = deps.build;
  deps.build = async (options, packager) => {
    const result = await build(options, packager);
    await fs.writeFile(path.join(deps.receiptDir, 'build.lock', 'owner.json'), '{"token":"someone-else"}');
    return result;
  };
  const previousExitCode = process.exitCode;
  await buildWithReceipt(STANDARD_ARGS, deps);
  assert.equal(process.exitCode, 1);
  process.exitCode = previousExitCode;
  assert.equal(await fs.readFile(path.join(deps.receiptDir, 'build.lock', 'owner.json'), 'utf8'), '{"token":"someone-else"}');
});

test('H3: two processes on the same output: the second fails without touching output, a later run succeeds', async t => {
  const root = await projectFixture(t);
  const work = await tempDir(t, 'draftbound-two-process-');
  const sevenZipDir = await tempDir(t, 'draftbound-fake7z-');
  const script = path.join(work, 'child.mjs');
  await fs.writeFile(script, `
    import { createRequire } from 'node:module';
    import { createFakeDeps, writeFakeSevenZip } from ${JSON.stringify(pathToFileURL(path.join(projectRoot, 'tests', 'release-build-receipt-fakes.mjs')).href)};
    const require = createRequire(import.meta.url);
    const { buildWithReceipt } = require(${JSON.stringify(path.join(projectRoot, 'scripts', 'build-windows.cjs'))});
    const [root, label, holdFile, startedMarker, sevenZipDir] = process.argv.slice(2);
    const deps = createFakeDeps({ root, sevenZip: await writeFakeSevenZip(sevenZipDir), scenario: { holdFile: holdFile || undefined, startedMarker: startedMarker || undefined } });
    try { await buildWithReceipt({ _: [], win: ['nsis', 'portable'], x64: true }, deps); console.log(label + ':OK:' + deps.calls.length); }
    catch (error) { console.log(label + ':ERR:' + (error.code ?? error.message) + ':' + deps.calls.length); process.exitCode = 3; }
  `);
  const hold = path.join(work, 'release-first'), started = path.join(work, 'first-started');
  const first = spawn(process.execPath, [script, root, 'first', hold, started, sevenZipDir], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
  let firstOut = '';
  first.stdout.on('data', chunk => { firstOut += chunk; });
  const firstExit = new Promise(resolve => first.on('close', resolve));
  for (let i = 0; i < 400 && !(await exists(started)); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(await exists(started), 'first build is running and holds the lock');
  const outputBefore = await fs.readdir(path.join(root, 'release', '0.3.2')).catch(() => []);
  const second = spawnSync(process.execPath, [script, root, 'second', '', '', sevenZipDir], { cwd: work, encoding: 'utf8', timeout: 30_000 });
  assert.match(second.stdout, /second:ERR:RECEIPT_BUILD_LOCKED:0/);
  assert.deepEqual(await fs.readdir(path.join(root, 'release', '0.3.2')).catch(() => []), outputBefore, 'second process did not touch output');
  await fs.writeFile(hold, 'go');
  assert.equal(await firstExit, 0, firstOut);
  assert.match(firstOut, /first:OK:1/);
  assert.ok(!(await exists(path.join(root, 'release', 'build-receipts', 'build.lock'))));
  const third = spawnSync(process.execPath, [script, root, 'third', '', '', sevenZipDir], { cwd: work, encoding: 'utf8', timeout: 30_000 });
  assert.match(third.stdout, /third:OK:1/);
  const receipts = (await fs.readdir(path.join(root, 'release', 'build-receipts'))).filter(name => name.startsWith('draftbound-build-receipt-'));
  assert.equal(receipts.length, 2);
});

// --- H1: synchronous in-process reservation ---------------------------------------------------------
test('H1: two calls created in the same turn: only the first runs, the second leaves no trace', async t => {
  const rootA = await projectFixture(t), rootB = await projectFixture(t);
  const depsA = createFakeDeps({ root: rootA, sevenZip: await fakeSevenZip(t) });
  const depsB = createFakeDeps({ root: rootB, sevenZip: await fakeSevenZip(t) });
  let packagersB = 0;
  depsB.Packager = class extends FakePackager { constructor(options) { super(options); packagersB++; } };
  const a = buildWithReceipt(STANDARD_ARGS, depsA);
  const b = buildWithReceipt(STANDARD_ARGS, depsB);
  const c = buildWithReceipt(STANDARD_ARGS, depsB);
  const [ra, rb, rc] = await Promise.allSettled([a, b, c]);
  assert.equal(ra.status, 'fulfilled', ra.reason?.message);
  for (const rejected of [rb, rc]) assert.equal(rejected.reason?.code, 'RECEIPT_BUILD_ALREADY_ACTIVE');
  assert.equal(packagersB, 0);
  assert.deepEqual(depsB.calls, []);
  assert.ok(!(await exists(path.join(rootB, 'release'))), 'no lock, record or output for the rejected calls');
});

test('H1: a rejected call cannot clear the active reservation; a third call during the active build is rejected too', async t => {
  const root = await projectFixture(t);
  const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
  let releaseGate;
  const gate = new Promise(resolve => { releaseGate = resolve; });
  const build = deps.build;
  deps.build = async (options, packager) => { await gate; return build(options, packager); };
  const first = buildWithReceipt(STANDARD_ARGS, deps);
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_ALREADY_ACTIVE');
  await new Promise(resolve => setTimeout(resolve, 20));
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_ALREADY_ACTIVE');
  releaseGate();
  await first;
});

test('H1: an early exception releases the reservation and the lock; a normal build works afterwards', async t => {
  const root = await projectFixture(t);
  const sevenZip = await fakeSevenZip(t);
  const throwing = createFakeDeps({ root, sevenZip });
  throwing.normalizeOptions = () => { throw new Error('normalize exploded'); };
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, throwing), /normalize exploded/);
  const throwingPackager = createFakeDeps({ root, sevenZip });
  throwingPackager.Packager = class { constructor() { throw new Error('packager exploded'); } };
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, throwingPackager), /packager exploded/);
  assert.ok(!(await exists(path.join(root, 'release'))), 'nothing written before the lock');
  const failingBuild = createFakeDeps({ root, sevenZip, scenario: { failIn: 'nsis' } });
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, failingBuild), /makensis failed/);
  assert.ok(!(await exists(path.join(root, 'release', 'build-receipts', 'build.lock'))));
  const ok = createFakeDeps({ root, sevenZip });
  await buildWithReceipt(STANDARD_ARGS, ok);
  assert.equal(ok.calls.length, 1);
});

test('H1/H2: inherited and repository-loaded builder tool overrides fail before Packager or lock creation', async t => {
  const root = await projectFixture(t);
  const name = 'ELECTRON_BUILDER_NSIS_DIR';
  const previous = process.env[name];
  const makeDeps = async () => {
    const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
    let packagers = 0;
    deps.Packager = class extends FakePackager { constructor(options) { super(options); packagers++; } };
    deps.packagerCount = () => packagers;
    return deps;
  };
  try {
    delete process.env[name];
    const inherited = await makeDeps();
    let inheritedLoaderCalls = 0;
    inherited.loadRepoBuilderEnv = async () => { inheritedLoaderCalls++; };
    process.env[name] = 'inherited-test-path';
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, inherited), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /inherited process environment/.test(error.message));
    assert.equal(inheritedLoaderCalls, 0);
    assert.equal(inherited.packagerCount(), 0);
    assert.deepEqual(inherited.calls, []);
    assert.ok(!(await exists(path.join(root, 'release'))));

    delete process.env[name];
    const loaded = await makeDeps();
    let loadedLoaderCalls = 0;
    loaded.loadRepoBuilderEnv = async () => { loadedLoaderCalls++; process.env[name] = 'repo-test-path'; };
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, loaded), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /repository electron-builder\.env/.test(error.message));
    assert.equal(loadedLoaderCalls, 1);
    assert.equal(loaded.packagerCount(), 0);
    assert.deepEqual(loaded.calls, []);
    assert.ok(!(await exists(path.join(root, 'release'))));
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
});

test('environment guard blocks direct tool paths while retaining checksum-validated cache and mirror settings', () => {
  const directToolPaths = [
    'ELECTRON_BUILDER_7ZIP_PATH',
    'ELECTRON_BUILDER_NSIS_DIR',
    'ELECTRON_BUILDER_NSIS_RESOURCES_DIR',
    'ELECTRON_BUILDER_WINDOWS_KITS_PATH',
    'ELECTRON_BUILDER_RCEDIT_PATH',
    'ELECTRON_BUILDER_ICONS_TOOLSET_DIR',
    'ELECTRON_BUILDER_OSSL_SIGNCODE_PATH',
    'SIGNTOOL_PATH',
    'ELECTRON_BUILDER_WINE_TOOLSET_DIR',
  ];
  for (const name of directToolPaths) {
    assert.throws(() => receiptModule.assertNoBuilderToolPathOverrides({ [name]: 'custom-tool-path' }, 'test environment'), error =>
      error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && error.message.includes(name), name);
  }
  const checksumValidatedPolicy = {
    ELECTRON_BUILDER_CACHE: 'cache-root',
    ELECTRON_BUILDER_BINARIES_CUSTOM_DIR: 'binary-cache-root',
    NPM_CONFIG_ELECTRON_BUILDER_BINARIES_CUSTOM_DIR: 'npm-binary-cache-root',
    npm_config_electron_builder_binaries_custom_dir: 'lowercase-npm-binary-cache-root',
    npm_package_config_electron_builder_binaries_custom_dir: 'package-binary-cache-root',
    ELECTRON_BUILDER_BINARIES_DOWNLOAD_OVERRIDE_URL: 'https://mirror.invalid/binaries',
    ELECTRON_BUILDER_BINARIES_ALLOW_HTTP: 'true',
  };
  assert.doesNotThrow(() => receiptModule.assertNoBuilderToolPathOverrides(checksumValidatedPolicy, 'test environment'));
});

test('H1: reservation covers repository environment loading so a concurrent call cannot race global env setup', async t => {
  const rootA = await projectFixture(t), rootB = await projectFixture(t);
  const depsA = createFakeDeps({ root: rootA, sevenZip: await fakeSevenZip(t) });
  const depsB = createFakeDeps({ root: rootB, sevenZip: await fakeSevenZip(t) });
  let signalStarted, releaseLoader;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const loaderGate = new Promise(resolve => { releaseLoader = resolve; });
  let loaderCallsA = 0, loaderCallsB = 0, packagersB = 0;
  depsA.loadRepoBuilderEnv = async () => { loaderCallsA++; signalStarted(); await loaderGate; };
  depsB.loadRepoBuilderEnv = async () => { loaderCallsB++; };
  depsB.Packager = class extends FakePackager { constructor(options) { super(options); packagersB++; } };
  const first = buildWithReceipt(STANDARD_ARGS, depsA);
  await started;
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, depsB), error => error.code === 'RECEIPT_BUILD_ALREADY_ACTIVE');
  assert.equal(loaderCallsA, 1);
  assert.equal(loaderCallsB, 0);
  assert.equal(packagersB, 0);
  assert.ok(!(await exists(path.join(rootB, 'release'))));
  releaseLoader();
  await first;
});

test('environment loader is anchored to the repository even when the caller has a foreign cwd', async t => {
  const root = await tempDir(t, 'draftbound-env-repo-');
  const foreignCwd = await tempDir(t, 'draftbound-env-cwd-');
  await fs.writeFile(path.join(root, 'electron-builder.env'), 'DRAFTBOUND_TEST_ENV=repo-value\n');
  await fs.writeFile(path.join(foreignCwd, 'electron-builder.env'), 'ELECTRON_BUILDER_NSIS_DIR=foreign-path\n');
  const observed = [];
  const loadRepoEnv = createRepoEnvLoader(root, async file => { observed.push(file); });
  await loadRepoEnv();
  assert.deepEqual(observed, [path.join(root, 'electron-builder.env')]);
  assert.notEqual(observed[0], path.join(foreignCwd, 'electron-builder.env'));

  const unsafeRoot = await tempDir(t, 'draftbound-env-unsafe-');
  await fs.writeFile(path.join(unsafeRoot, 'electron-builder.env'), 'ELECTRON_BUILDER_NSIS_DIR=repo-tool-path\n');
  let unsafeLoadCalls = 0;
  const unsafeLoader = createRepoEnvLoader(unsafeRoot, async () => { unsafeLoadCalls++; });
  await assert.rejects(unsafeLoader(), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /repository electron-builder\.env/.test(error.message));
  assert.equal(unsafeLoadCalls, 0, 'repository tool override is rejected before mutating process.env');
});

// --- H2: bound project, configuration and output -----------------------------------------------------
test('H2: other projectDir, alternative/inline/dot config, prepackaged, publish and other forms are rejected without traces', async t => {
  const root = await projectFixture(t);
  const other = await projectFixture(t);
  const cases = {
    otherProjectDir: { ...STANDARD_ARGS, projectDir: other, project: other },
    alternativeConfig: { ...STANDARD_ARGS, config: path.join(other, 'electron-builder.yml'), c: path.join(other, 'electron-builder.yml') },
    dotConfig: { ...STANDARD_ARGS, config: { directories: { output: 'release/0.3.2' } }, c: { directories: { output: 'release/0.3.2' } } },
    mixedConfig: { ...STANDARD_ARGS, config: [path.join(root, 'electron-builder.yml'), { extraMetadata: { main: 'x' } }] },
    prepackaged: { ...STANDARD_ARGS, prepackaged: 'release/0.3.2/win-unpacked', pd: 'release/0.3.2/win-unpacked' },
    publish: { ...STANDARD_ARGS, publish: 'always', p: 'always' },
    publishNever: { ...STANDARD_ARGS, publish: 'never', p: 'never' },
    onlyNsis: { ...STANDARD_ARGS, win: ['nsis'], w: ['nsis'], windows: ['nsis'] },
    archSuffix: { ...STANDARD_ARGS, win: ['nsis:ia32', 'portable'], w: ['nsis:ia32', 'portable'], windows: ['nsis:ia32', 'portable'] },
    otherArch: { ...STANDARD_ARGS, ia32: true },
    missingX64: { ...STANDARD_ARGS, x64: undefined },
    mac: { ...STANDARD_ARGS, mac: ['dmg'], m: ['dmg'] },
    dir: { ...STANDARD_ARGS, dir: true },
    unknown: { ...STANDARD_ARGS, frobnicate: 1 },
    positional: { ...STANDARD_ARGS, _: ['publish'] },
    notObject: null,
  };
  for (const [name, args] of Object.entries(cases)) {
    const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
    let packagers = 0;
    deps.Packager = class extends FakePackager { constructor(options) { super(options); packagers++; } };
    await assert.rejects(buildWithReceipt(args, deps), error => error.code === 'RECEIPT_BUILD_ARGUMENTS_UNSUPPORTED', name);
    assert.equal(packagers, 0, name);
    assert.deepEqual(deps.calls, [], name);
    assert.ok(!(await exists(path.join(root, 'release'))), `${name}: no lock, record or output`);
  }
});

test('H2: an equivalent spelling of the repository and its config is accepted and normalised to the pinned paths', async t => {
  const root = await projectFixture(t);
  const spelled = path.join(root, 'scripts', '..') + path.sep;
  const config = path.join(root, '.', 'electron-builder.yml');
  const variant = process.platform === 'win32' ? spelled.toUpperCase() : spelled;
  const run = await runFakeBuild(t, {}, { root, args: { ...STANDARD_ARGS, projectDir: variant, project: variant, config, c: config } });
  assert.equal(run.error, undefined, run.error?.message);
  assert.equal(run.calls[0].projectDir, root);
  assert.equal(run.calls[0].config, path.join(root, 'electron-builder.yml'));
});

test('H2: preflight rejects unpinned input chains before any lock or output', async t => {
  const cases = {
    packageBuildField: async root => fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'draftbound', version: '0.3.2', build: { appId: 'x' } })),
    reactPreset: async root => fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'draftbound', version: '0.3.2', dependencies: { 'react-scripts': '5' } })),
    twoPackageApp: async root => { await fs.mkdir(path.join(root, 'app')); await fs.writeFile(path.join(root, 'app', 'package.json'), '{}'); },
    twoPackageWww: async root => { await fs.mkdir(path.join(root, 'www')); await fs.writeFile(path.join(root, 'www', 'package.json'), '{}'); },
    extendsKey: async root => fs.appendFile(path.join(root, 'electron-builder.yml'), 'extends: other.yml\n'),
    appDirectory: async root => fs.writeFile(path.join(root, 'electron-builder.yml'), 'directories:\n  output: release/0.3.2\n  app: app\n'),
    otherOutput: async root => fs.writeFile(path.join(root, 'electron-builder.yml'), 'directories:\n  output: dist\n'),
    prepackagedKey: async root => fs.appendFile(path.join(root, 'electron-builder.yml'), 'prepackaged: x\n'),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const root = await projectFixture(t);
    await mutate(root);
    const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED', name);
    assert.deepEqual(deps.calls, [], name);
    assert.ok(!(await exists(path.join(root, 'release'))), name);
  }
});

test('H3: parsed YAML blocks NSIS script/tool substitutions while retaining the reviewed include', async t => {
  const valid = await projectFixture(t, { yml: 'appId: fixture\nbuildVersion: 0.3.2.0\ndirectories: { output: release/0.3.2, buildResources: desktop }\nnsis: { include: desktop/installer.nsh }\n' });
  const inputs = await receiptModule.verifyBuildInputs({ projectRoot: valid });
  assert.ok(receiptModule.samePath(inputs.buildResourcesDirectory, path.join(valid, 'desktop')));

  const invalidConfigs = {
    flowScript: 'appId: fixture\ndirectories: { output: release/0.3.2, buildResources: desktop }\nnsis: { script: custom.nsi }\n',
    customBinary: 'appId: fixture\ndirectories: { output: release/0.3.2, buildResources: desktop }\nnsis: { customNsisBinary: { version: custom } }\n',
    customResources: 'appId: fixture\ndirectories: { output: release/0.3.2, buildResources: desktop }\nnsis: { customNsisResources: { version: custom } }\n',
    customToolset: 'appId: fixture\ndirectories: { output: release/0.3.2, buildResources: desktop }\ntoolsets: { nsis: 1.2.1 }\n',
    includeChanged: 'appId: fixture\ndirectories: { output: release/0.3.2, buildResources: desktop }\nnsis: { include: alternate.nsh }\n',
    scalarTopLevel: '- not-a-config-mapping\n',
  };
  for (const [name, yml] of Object.entries(invalidConfigs)) {
    const root = await projectFixture(t, { yml });
    let packagers = 0;
    const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
    deps.Packager = class extends FakePackager { constructor(options) { super(options); packagers++; } };
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED', name);
    assert.equal(packagers, 0, name);
    assert.deepEqual(deps.calls, [], name);
    assert.ok(!(await exists(path.join(root, 'release'))), name);
  }
});

test('receipt preflight records the corrective display version and binds output to its revision directory', async t => {
  const root = await projectFixture(t, { yml: 'appId: fixture\nbuildVersion: 0.3.2.1\nbuildNumber: \'1\'\ndirectories: { output: release/0.3.2.1, buildResources: desktop }\nnsis: { include: desktop/installer.nsh }\n' });
  const revisedMetadata = { name: 'draftbound', version: '0.3.2', draftboundBuildRevision: 1, main: 'desktop/main.mjs' };
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(revisedMetadata));
  await writeInstallerVersion(root, revisedMetadata);
  const installerVersionFile = path.join(root, 'desktop', 'installer-version.nsh');
  const alignedInstallerVersion = await fs.readFile(installerVersionFile, 'utf8');
  await fs.writeFile(installerVersionFile, alignedInstallerVersion.replace('DB_RELEASE_VERSION "0.3.2.1"', 'DB_RELEASE_VERSION "0.3.2"'));
  await assert.rejects(receiptModule.verifyBuildInputs({ projectRoot: root }), /DB_RELEASE_VERSION is 0\.3\.2, expected 0\.3\.2\.1/);
  await fs.writeFile(installerVersionFile, alignedInstallerVersion.replace('DB_WINDOWS_BUILD_VERSION "0.3.2.1"', 'DB_WINDOWS_BUILD_VERSION "0.3.2.0"'));
  await assert.rejects(receiptModule.verifyBuildInputs({ projectRoot: root }), /DB_WINDOWS_BUILD_VERSION is 0\.3\.2\.0, expected 0\.3\.2\.1/);
  await fs.writeFile(installerVersionFile, alignedInstallerVersion);
  const inputs = await receiptModule.verifyBuildInputs({ projectRoot: root });
  assert.deepEqual([inputs.packageVersion, inputs.packageRevision, inputs.version], ['0.3.2', 1, '0.3.2.1']);
  assert.equal(inputs.outputDirectory, path.join(root, 'release', '0.3.2.1'));

  const recorder = new receiptModule.BuildReceiptRecorder({ projectRoot: root, version: inputs.version,
    receiptDir: path.join(root, 'receipts'), packager: {}, archName: () => 'x64' });
  assert.equal(recorder.expectedOutDir, path.join(root, 'release', '0.3.2.1'));
  await recorder.start();
  const runningFile = (await fs.readdir(recorder.receiptDir)).find(name => name.endsWith('.running.json'));
  assert.ok(runningFile);
  const running = JSON.parse(await fs.readFile(path.join(recorder.receiptDir, runningFile), 'utf8'));
  assert.equal(running.version, '0.3.2.1');

  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'draftbound', version: '0.3.2', draftboundBuildRevision: 65536 }));
  await assert.rejects(receiptModule.verifyBuildInputs({ projectRoot: root }), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /Build revision must be an integer within 0\.\.65535/.test(error.message));
});

test('H3: direct and effective buildResources reject auto-discovered scripts and retain unknown I/O failures', async t => {
  const root = await projectFixture(t);
  const resourceDir = path.join(root, 'desktop');
  await fs.mkdir(resourceDir, { recursive: true });
  await fs.writeFile(path.join(resourceDir, 'installer.nsi'), '; unpinned custom script');
  await assert.rejects(receiptModule.verifyBuildInputs({ projectRoot: root }), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /auto-discovered installer\.nsi/.test(error.message));
  await assert.rejects(receiptModule.assertNoAutodiscoveredInstaller(resourceDir, { lstat: async () => { throw Object.assign(new Error('access denied'), { code: 'EACCES' }); } }), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /EACCES/.test(error.message));
  await assert.doesNotReject(receiptModule.assertNoAutodiscoveredInstaller(resourceDir, { lstat: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); } }));

  const cleanRoot = await projectFixture(t);
  const safeInputs = await receiptModule.verifyBuildInputs({ projectRoot: cleanRoot });
  const safeConfig = { directories: { output: 'release/0.3.2', buildResources: 'desktop' } };
  const makePlatformPackager = ({ config = safeConfig, resources = path.join(cleanRoot, 'desktop'), omitConfig = false, omitResources = false, unreadableConfig = false, unreadableResources = false } = {}) => {
    const info = { config, buildResourcesDir: resources, projectDir: cleanRoot, options: {} };
    if (omitConfig) delete info.config;
    if (omitResources) delete info.buildResourcesDir;
    if (unreadableConfig) Object.defineProperty(info, 'config', { get() { throw Object.assign(new Error('config read failed'), { code: 'EACCES' }); } });
    if (unreadableResources) Object.defineProperty(info, 'buildResourcesDir', { get() { throw Object.assign(new Error('resource read failed'), { code: 'EACCES' }); } });
    return { packager: new FakePlatformPackager(info) };
  };
  await assert.doesNotReject(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager(), safeInputs));
  const badEffective = { directories: { output: 'release/0.3.2', buildResources: 'desktop' }, nsis: { script: 'late-custom.nsi' } };
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ config: badEffective }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /nsis\.script/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ resources: path.join(cleanRoot, 'other') }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /buildResourcesDir differs/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs({}, safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /PlatformPackager is unavailable/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ omitConfig: true }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /effective packager\.config is unavailable/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ unreadableConfig: true }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /cannot read effective packager\.config/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ omitResources: true }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /buildResourcesDir is unavailable/.test(error.message));
  await assert.rejects(receiptModule.verifyAfterPackBuildInputs(makePlatformPackager({ unreadableResources: true }), safeInputs), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && /cannot read platformPackager\.info\.buildResourcesDir/.test(error.message));
});

test('H3: effective config and buildResources are required by the afterPack hook before payload generation', async t => {
  const badEffective = { directories: { output: 'release/0.3.2', buildResources: 'desktop' }, nsis: { script: 'late-custom.nsi' } };
  const cases = [
    ['unsafe effective config', { effectiveConfigOverride: badEffective }, /nsis\.script/],
    ['missing effective config', { omitEffectiveConfig: true }, /effective packager\.config is unavailable/],
    ['unreadable effective config', { unreadableEffectiveConfig: true }, /cannot read effective packager\.config/],
    ['missing effective buildResourcesDir', { omitBuildResourcesDir: true }, /buildResourcesDir is unavailable/],
    ['unreadable effective buildResourcesDir', { unreadableBuildResourcesDir: true }, /cannot read platformPackager\.info\.buildResourcesDir/],
  ];
  for (const [name, scenario, message] of cases) {
    const root = await projectFixture(t);
    const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t), scenario });
    await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED' && message.test(error.message), name);
    assert.equal(deps.scenario.helper, undefined, `${name}: no payload or NSIS work`);
    const files = await fs.readdir(deps.receiptDir);
    const diagnostics = files.filter(filename => filename.startsWith('draftbound-build-') && filename.endsWith('.failed.json'));
    assert.equal(diagnostics.length, 1, `${name}: the rejected build retains an incomplete diagnostic`);
  }
});

test('H2: a packager on another project is rejected before the lock; another output aborts at afterPack before payload/NSIS', async t => {
  const root = await projectFixture(t);
  const deps = createFakeDeps({ root, sevenZip: await fakeSevenZip(t) });
  deps.Packager = class extends FakePackager { constructor(options) { super({ ...options, projectDir: path.dirname(root) }); } };
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, deps), error => error.code === 'RECEIPT_BUILD_INPUT_NOT_PINNED');
  assert.ok(!(await exists(path.join(root, 'release'))));
  const elsewhere = await tempDir(t, 'draftbound-other-output-');
  const run = await expectIncomplete(t, { outDirOverride: elsewhere }, /packager output directory is not release\/<version>/, { root: await projectFixture(t) });
  assert.equal(run.error.code, 'RECEIPT_BUILD_INPUT_NOT_PINNED');
  assert.equal(run.scenario.helper, undefined, 'no payload or NSIS step after the binding violation');
  const twoPackage = createFakeDeps({ root: await projectFixture(t), sevenZip: await fakeSevenZip(t) });
  twoPackage.Packager = class extends FakePackager { constructor(options) { super(options); this.appDir = path.join(this.projectDir, 'app'); } };
  await assert.rejects(buildWithReceipt(STANDARD_ARGS, twoPackage), /appDir differs from the repository/);
});

test('H2: from a foreign cwd the real Packager and the receipt wrapper both use the pinned repository', async t => {
  const cwd = await tempDir(t, 'draftbound-foreign-cwd-');
  const script = path.join(cwd, 'probe.cjs');
  await fs.writeFile(script, `
    const path = require('node:path');
    const receipt = require(${JSON.stringify(path.join(projectRoot, 'scripts', 'release-build-receipt.cjs'))});
    const { loadBuilderDeps } = require(${JSON.stringify(path.join(projectRoot, 'scripts', 'build-windows.cjs'))});
    const deps = loadBuilderDeps();
    const options = receipt.validateBuildArguments({ _: [], win: ['nsis', 'portable'], w: ['nsis', 'portable'], windows: ['nsis', 'portable'], x64: true, $0: 'x' }, { projectRoot: deps.projectRoot });
    const packager = new deps.Packager(deps.normalizeOptions(options));
    console.log(JSON.stringify({ cwd: process.cwd(), projectDir: packager.projectDir, config: packager.options.config, same: receipt.samePath(packager.projectDir, ${JSON.stringify(projectRoot)}) }));
  `);
  const before = await fs.readdir(cwd);
  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  const probe = JSON.parse(result.stdout.trim().split('\n').pop());
  assert.equal(probe.same, true);
  assert.ok(!receiptModule.samePath(probe.projectDir, cwd));
  assert.ok(receiptModule.samePath(probe.config, path.join(projectRoot, 'electron-builder.yml')));
  assert.deepEqual(await fs.readdir(cwd), before, 'constructing the real Packager wrote nothing');
});

// --- observers, records, import/help --------------------------------------------------------------
test('observers: preserved call contract, single installation, unsupported shape, restore, foreign targets', async () => {
  class Target { async buildAppPackage(a, b, c) { return { args: [a, b, c], self: this }; } async executeMakensis(d, c, s, o) { return [d, c, s, o, this]; } }
  class Helper { async packArch(arch, target, extra) { return { fileInfo: null, arch, target, extra, self: this }; } }
  const originals = [Target.prototype.buildAppPackage, Target.prototype.executeMakensis, Helper.prototype.packArch];
  const seen = [];
  const uninstall = receiptModule.installBuilderObservers({ NsisTarget: Target, AppPackageHelper: Helper, getRecorder: target => { seen.push(target); return null; } });
  assert.throws(() => receiptModule.installBuilderObservers({ NsisTarget: Target, AppPackageHelper: Helper, getRecorder: () => null }), /ALREADY_INSTALLED/);
  const target = new Target(), helper = new Helper();
  const built = await target.buildAppPackage('dir', 1, 'extra');
  assert.deepEqual(built.args, ['dir', 1, 'extra']); assert.equal(built.self, target);
  const compiled = await target.executeMakensis({ A: 1 }, { OutFile: '"x"' }, 'script');
  assert.equal(compiled.length, 5); assert.equal(compiled[3], undefined); assert.equal(compiled[4], target);
  const packed = await helper.packArch(1, target, 'more');
  assert.deepEqual([packed.arch, packed.target, packed.extra, packed.self], [1, target, 'more', helper]);
  assert.ok(seen.length >= 3, 'foreign targets are only passed through');
  uninstall();
  uninstall();
  assert.deepEqual([Target.prototype.buildAppPackage, Target.prototype.executeMakensis, Helper.prototype.packArch], originals);
  assert.equal(Target.prototype[receiptModule.OBSERVERS], undefined);
  assert.throws(() => receiptModule.installBuilderObservers({ NsisTarget: class {}, AppPackageHelper: Helper, getRecorder: () => null }), /UNSUPPORTED_BUILDER_SHAPE/);
});

test('receipt state files are never overwritten and invalid build IDs are rejected', async t => {
  const root = await projectFixture(t);
  const buildId = receiptModule.createBuildId();
  const recorder = new receiptModule.BuildReceiptRecorder({ projectRoot: root, version: '0.3.2', receiptDir: path.join(root, 'receipts'), packager: {}, archName: () => 'x64', buildId });
  await recorder.start();
  const again = new receiptModule.BuildReceiptRecorder({ projectRoot: root, version: '0.3.2', receiptDir: path.join(root, 'receipts'), packager: {}, archName: () => 'x64', buildId });
  await assert.rejects(again.start(), error => error.code === 'EEXIST');
  assert.throws(() => new receiptModule.BuildReceiptRecorder({ projectRoot: root, version: '0.3.2', receiptDir: root, packager: {}, archName: () => 'x64', buildId: 'latest' }), /BUILD_ID_INVALID/);
});

test('import and --help install no observers, start no build and create no receipt files', async t => {
  const { loadBuilderDeps } = require('../scripts/build-windows.cjs');
  const deps = loadBuilderDeps();
  assert.equal(deps.NsisTarget.prototype[receiptModule.OBSERVERS], undefined);
  assert.equal(deps.AppPackageHelper.prototype[receiptModule.OBSERVERS], undefined);
  const receipts = path.join(projectRoot, 'release', 'build-receipts');
  const before = await fs.readdir(receipts).catch(() => null);
  const cwd = await tempDir(t, 'draftbound-help-');
  await fs.writeFile(path.join(cwd, 'electron-builder.env'), 'ELECTRON_BUILDER_NSIS_DIR=foreign-cwd-path\n');
  const result = spawnSync(process.execPath, [path.join(projectRoot, 'scripts', 'build-windows.cjs'), '--help'], { cwd, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--win/);
  assert.deepEqual(await fs.readdir(receipts).catch(() => null), before);
  assert.deepEqual(await fs.readdir(cwd), ['electron-builder.env']);
});
