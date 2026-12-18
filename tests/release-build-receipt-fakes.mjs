// Test helper (not a test file): fake 7za and fake builder classes that follow the call order of
// app-builder-lib 26.15.3 (packArch -> buildAppPackage, helper makensis for nsis, final makensis,
// blockmap event, exe event; the payload is deleted at the end). Usable in-process and from small
// child Node processes. Never starts a real builder, 7za, NSIS, Electron, Java or installer.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const FAKE_7ZA = `
import fs from 'node:fs';
const args = process.argv.slice(2), mode = process.env.FAKE7Z_MODE || 'ok';
if (process.env.FAKE7Z_ARGS_LOG) fs.appendFileSync(process.env.FAKE7Z_ARGS_LOG, JSON.stringify(args) + '\\n');
const command = args[0], payload = args[args.length - 2], member = payload + '.member';
if (mode === 'hang') setInterval(() => {}, 1000);
else if (mode === 'exit2') process.exit(2);
else if (command === 'l') {
  if (mode === 'missing') process.exit(0);
  const size = fs.statSync(member).size + (mode === 'size' ? 1 : 0);
  const name = mode === 'wrongmember' ? 'resources\\\\other.asar' : 'resources\\\\app.asar';
  let out = 'Path = ' + name + '\\nFolder = -\\nSize = ' + size + '\\n\\n';
  if (mode === 'two') out += out;
  process.stdout.write(out);
} else if (command === 'e') {
  if (mode === 'stderr') process.stderr.write('WARNING: unexpected\\n');
  if (mode === 'empty') process.exit(0);
  fs.createReadStream(member).pipe(process.stdout);
}`;

export const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');

export async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writeFakeSevenZip(dir, mode = 'ok', extraEnv = {}) {
  const script = path.join(dir, 'fake-7za.mjs');
  await fs.writeFile(script, FAKE_7ZA);
  return { file: process.execPath, prefixArgs: [script], env: { ...process.env, FAKE7Z_MODE: mode, ...extraEnv } };
}

/** Minimal project that satisfies the receipt preflight (pinned files, output release/0.3.2). */
export async function writeProjectFixture(root, { yml } = {}) {
  const files = {
    'package.json': JSON.stringify({ name: 'draftbound', version: '0.3.2', main: 'desktop/main.mjs' }),
    'electron-builder.yml': yml ?? 'appId: fixture\nbuildVersion: 0.3.2.0\ndirectories:\n  output: release/0.3.2\n  buildResources: desktop\nfiles:\n  - desktop/**/*\n',
    'scripts/build-windows.cjs': '// wrapper fixture',
    'scripts/release-build-receipt.cjs': '// recorder fixture',
  };
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.join(root, path.dirname(file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  return root;
}

export class FakeAppPackageHelper {
  constructor() { this.cache = new Map(); this.buildCount = 0; }
  async packArch(arch, target) {
    if (!this.cache.has(arch)) { this.buildCount++; this.cache.set(arch, target.buildAppPackage(target.appOutDir, arch).then(fileInfo => ({ fileInfo, unpackedSize: 1 }))); }
    return this.cache.get(arch);
  }
}

export class FakeNsisTarget {
  constructor(platformPackager, name, outDir, helper, appOutDir, scenario) {
    Object.assign(this, { packager: platformPackager, name, outDir, packageHelper: helper, appOutDir, scenario });
  }
  async buildAppPackage(appOutDir, arch) {
    const file = path.join(this.scenario.payloadDir ?? this.outDir, 'Draftbound-0.3.2-x64.nsis.7z');
    const bytes = Buffer.from(`payload:${this.scenario.payloadSeed ?? 'one'}`);
    await fs.writeFile(file, bytes);
    const asar = await fs.readFile(path.join(appOutDir, 'resources', 'app.asar'));
    await fs.writeFile(`${file}.member`, this.scenario.embeddedAsar ?? asar);
    const digest = this.scenario.builderSha512 ?? createHash('sha512').update(bytes).digest('base64');
    return { path: file, size: bytes.length, sha512: digest };
  }
  async executeMakensis(defines, commands) {
    if ('BUILD_UNINSTALLER' in defines) return 'helper';
    if (this.scenario.replacePayloadDuringCompile === this.name) await fs.writeFile(defines.APP_64, 'payload replaced while compiling');
    await fs.writeFile(commands.OutFile.slice(1, -1), `installer:${this.name}:${defines.APP_64_HASH}`);
    return 'final';
  }
  async finishBuild() {
    const info = this.packager.info;
    const { fileInfo } = await this.packageHelper.packArch(1, this);
    const defines = { APP_64: fileInfo.path, APP_64_HASH: Buffer.from(fileInfo.sha512, 'base64').toString('hex').toUpperCase() };
    const installer = path.join(this.outDir, this.name === 'nsis' ? 'Draftbound-0.3.2-Setup.exe' : 'Draftbound-0.3.2-Windows.exe');
    if (this.scenario.replacePayloadBeforeCompile === this.name) await fs.writeFile(fileInfo.path, 'payload replaced after measurement');
    if (this.scenario.deletePayloadBeforeCompile === this.name) await fs.rm(fileInfo.path);
    if (this.name === 'nsis') assert.equal(await this.executeMakensis({ ...defines, BUILD_UNINSTALLER: null }, { OutFile: `"${installer}"` }), 'helper');
    assert.equal(await this.executeMakensis(defines, { OutFile: `"${installer}"` }), 'final');
    if (this.name === 'nsis') {
      await fs.writeFile(`${installer}.blockmap`, 'blockmap');
      await info.emitArtifactBuildCompleted({ file: `${installer}.blockmap`, target: this, arch: null, packager: this.packager });
    }
    if (this.scenario.skipEventFor === this.name) return;
    await info.emitArtifactBuildCompleted({ file: installer, target: this, arch: 1, packager: this.packager });
    if (this.scenario.replaceAfterEvent === this.name) await fs.writeFile(installer, 'replaced later');
  }
}

export class FakePackager {
  constructor(options) {
    this.options = options;
    this.projectDir = options?.projectDir ?? process.cwd();
    this.appDir = this.projectDir;
    this.afterPack = [];
    this.artifacts = [];
    this.cancellationToken = { cancelled: false };
    FakePackager.instances.push(this);
  }
  onAfterPack(handler) { this.afterPack.push(handler); return this; }
  onArtifactCreated(handler) { this.artifacts.push(handler); return this; }
  async emitAfterPack(context) { for (const handler of this.afterPack) await handler(context); }
  async emitArtifactBuildCompleted(event) { for (const handler of this.artifacts) await handler(event); }
}
FakePackager.instances = [];

// Mirrors app-builder-lib 26.15.3 PlatformPackager's config/buildResourcesDir getters.
export class FakePlatformPackager {
  constructor(info) { this.info = info; }
  get config() { return this.info.config; }
  get buildResourcesDir() { return this.info.buildResourcesDir; }
}

async function waitForFile(file, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fs.stat(file).then(() => true, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`timeout waiting for ${file}`);
}

/** Dependencies for buildWithReceipt that drive the fake builder in the real call order. */
export function createFakeDeps({ root, receiptDir = path.join(root, 'release', 'build-receipts'), sevenZip, scenario = {}, calls = [] }) {
  const outDir = path.join(root, 'release', '0.3.2');
  const appOutDir = path.join(outDir, 'win-unpacked');
  return {
    outDir, appOutDir, receiptDir, calls, scenario,
    normalizeOptions: options => ({ ...options, normalized: true }),
    Packager: FakePackager, NsisTarget: FakeNsisTarget, AppPackageHelper: FakeAppPackageHelper,
    // This fake only emits a text payload. Real adapter passes run in installer-guard.test.mjs.
    adaptNsis: ({ invoke, defines, script }) => invoke(defines, script),
    sevenZipResolver: async () => sevenZip, archName: arch => { if (arch !== 1) throw new Error('RECEIPT_ARCH_UNKNOWN'); return 'x64'; },
    projectRoot: root, appBuilderLibVersion: '26.15.3', argv: ['--win', 'nsis', 'portable', '--x64'], timeoutMs: 10_000, settleMs: 2_000,
    build: async (options, packager) => {
      calls.push(options);
      if (scenario.startedMarker) await fs.writeFile(scenario.startedMarker, String(process.pid));
      if (scenario.holdFile) await waitForFile(scenario.holdFile);
      packager.config = Object.hasOwn(scenario, 'effectiveConfigOverride') ? scenario.effectiveConfigOverride : {
        directories: { output: 'release/0.3.2', buildResources: 'desktop' },
      };
      packager.buildResourcesDir = scenario.buildResourcesDirOverride ?? path.join(root, 'desktop');
      if (scenario.omitEffectiveConfig) delete packager.config;
      if (scenario.unreadableEffectiveConfig) Object.defineProperty(packager, 'config', {
        configurable: true,
        get() { throw Object.assign(new Error('fixture config is unreadable'), { code: 'EACCES' }); },
      });
      if (scenario.omitBuildResourcesDir) delete packager.buildResourcesDir;
      if (scenario.unreadableBuildResourcesDir) Object.defineProperty(packager, 'buildResourcesDir', {
        configurable: true,
        get() { throw Object.assign(new Error('fixture resources path is unreadable'), { code: 'EACCES' }); },
      });
      const platformPackager = new FakePlatformPackager(packager);
      await fs.mkdir(path.join(appOutDir, 'resources'), { recursive: true });
      await fs.writeFile(path.join(appOutDir, 'resources', 'app.asar'), scenario.asarContent ?? 'asar-content');
      await packager.emitAfterPack({ appOutDir: scenario.appOutDirOverride ?? appOutDir, outDir: scenario.outDirOverride ?? outDir, arch: 1, packager: platformPackager, targets: [] });
      if (scenario.changeAsarAfterPack) await fs.writeFile(path.join(appOutDir, 'resources', 'app.asar'), 'changed-asar');
      if (scenario.changeSourceDuringBuild) await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'draftbound', version: '0.3.2', changed: true }));
      const helper = new FakeAppPackageHelper();
      scenario.helper = helper;
      for (const name of ['nsis', 'portable']) {
        if (scenario.failIn === name) throw new Error('makensis failed');
        if (scenario.cancelBefore === name) { packager.cancellationToken.cancelled = true; break; }
        await new FakeNsisTarget(platformPackager, name, outDir, helper, appOutDir, scenario).finishBuild();
      }
      await fs.rm(path.join(scenario.payloadDir ?? outDir, 'Draftbound-0.3.2-x64.nsis.7z'), { force: true });
      return ['artifacts'];
    },
  };
}
