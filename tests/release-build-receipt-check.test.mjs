// Pure schema-2 receipt evaluation: no files, no processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBuildRunReceipt, decodeBuilderSha512 } from '../scripts/release-build-receipt-check.mjs';
import { evaluateBuildRunReceipt as reExported } from '../scripts/release-package-checks.mjs';
import { validFixture, OTHER_BUILD_ID, sha256, sha512, base64Of } from './release-build-receipt-fixture.mjs';

const evaluate = fixture => evaluateBuildRunReceipt(fixture);
const problemsOf = result => Object.entries(result.categories ?? {}).flatMap(([category, list]) => list.map(message => `${category}: ${message}`));
function expectFailure(mutate, pattern, category) {
  const fixture = validFixture();
  mutate(fixture);
  const result = evaluate(fixture);
  assert.equal(result.status, 'failed', `expected failure for ${pattern}`);
  const problems = problemsOf(result);
  assert.ok(problems.some(item => pattern.test(item) && (!category || item.startsWith(`${category}:`))), `${pattern} in ${problems.join(' | ')}`);
}

test('a complete receipt with one cached payload shared by both targets passes', () => {
  const result = evaluate(validFixture());
  assert.equal(result.status, 'passed', problemsOf(result).join(' | '));
  assert.match(result.basis, /not an independent extraction/);
  assert.equal(reExported, evaluateBuildRunReceipt);
});

test('separate payloads per target pass only when each target is bound to its own measured payload', () => {
  const fixture = validFixture();
  const second = { ...fixture.receipt.payloads[0], id: 'x64-2', sha512: sha512('payload-2'), sha256: sha256('payload-2'), file: 'second.nsis.7z' };
  second.builderSha512Base64 = base64Of(second.sha512);
  fixture.receipt.payloads.push(second);
  fixture.receipt.consumptions[1].payloadId = 'x64-2';
  Object.assign(fixture.receipt.compilations[1], { payloadId: 'x64-2', app64Sha512: second.sha512, payloadFile: 'second.nsis.7z' });
  fixture.receipt.artifacts[1].payloadId = 'x64-2';
  assert.equal(evaluate(fixture).status, 'passed', problemsOf(evaluate(fixture)).join(' | '));
  expectFailure(value => { value.receipt.consumptions[1].payloadId = 'x64-1'; value.receipt.payloads.push({ ...value.receipt.payloads[0], id: 'x64-2' }); value.receipt.artifacts[1].payloadId = 'x64-2'; },
    /different payloads/, 'payloadBinding');
  expectFailure(value => { value.receipt.compilations[1].app64Sha512 = sha512('other'); }, /APP_64_HASH differs/, 'payloadBinding');
  expectFailure(value => { value.receipt.compilations[1].payloadFile = 'other.7z'; }, /APP_64 file differs/, 'payloadBinding');
  expectFailure(value => { value.receipt.compilations[0].file = value.receipt.compilations[1].file; }, /compiled file differs/, 'payloadBinding');
  expectFailure(value => { value.receipt.consumptions.pop(); }, /payload consumption missing/, 'payloadBinding');
});

test('missing or invalid hashes and sizes fail (undefined, negative, NaN, unsafe)', () => {
  const badValues = [undefined, null, -1, 0, Number.NaN, 2 ** 53, 1.5, '1000'];
  for (const value of badValues) {
    expectFailure(fixture => { fixture.receipt.artifacts[0].bytes = value; }, /hash or size invalid|differs from the receipt/, 'artifacts');
    expectFailure(fixture => { fixture.receipt.payloads[0].bytes = value; }, /payload record .* invalid/, 'payloadBinding');
    expectFailure(fixture => { fixture.receipt.afterPack[0].appAsarBytes = value; }, /afterPack record incomplete/, 'asarChain');
    expectFailure(fixture => { fixture.measured.artifacts['Draftbound-0.3.2-Setup.exe'].bytes = value; }, /current artifact measurement missing or invalid/, 'artifacts');
  }
  for (const key of ['packageJsonSha256', 'builderConfigSha256', 'buildWrapperSha256', 'receiptRecorderSha256']) {
    expectFailure(fixture => { delete fixture.receipt.source[key]; delete fixture.measured[key]; }, new RegExp(`receipt ${key} is not a SHA-256`), 'source');
    expectFailure(fixture => { fixture.measured[key] = undefined; }, new RegExp(`current ${key} measurement missing`), 'source');
    expectFailure(fixture => { fixture.receipt.source[key] = sha256('changed'); }, new RegExp(`${key} differs`), 'source');
  }
  expectFailure(fixture => { fixture.receipt.artifacts[0].sha256 = 'ABC'; }, /hash or size invalid/, 'artifacts');
  expectFailure(fixture => { fixture.receipt.payloads[0].appAsar.sha256 = undefined; }, /payload record/, 'payloadBinding');
  expectFailure(fixture => { fixture.measured.appAsarSha256 = undefined; }, /current app.asar measurement missing/, 'asarChain');
  expectFailure(fixture => { fixture.receipt.finalCheck = {}; }, /finalCheck incomplete/, 'asarChain');
  expectFailure(fixture => { fixture.receipt.artifacts = [{}, {}]; }, /artifact record incomplete/, 'artifacts');
});

test('a payload that is consistent only inside the receipt still fails against independent measurements', () => {
  const fixture = validFixture();
  const forged = sha256('forged-asar');
  fixture.receipt.afterPack[0].appAsarSha256 = forged;
  fixture.receipt.payloads[0].appAsar.sha256 = forged;
  fixture.receipt.finalCheck.winUnpackedAppAsarSha256 = forged;
  const result = evaluate(fixture);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.categories.asarChain, ['current verified app.asar differs from the build-run app.asar']);
  expectFailure(value => { value.receipt.payloads[0].appAsar.sha256 = sha256('other'); }, /payload app.asar differs from afterPack/, 'asarChain');
  expectFailure(value => { value.receipt.finalCheck.winUnpackedAppAsarSha256 = sha256('other'); }, /final win-unpacked app.asar differs/, 'asarChain');
});

test('wrong build ID or version, an older selected receipt and non-complete states fail', () => {
  expectFailure(value => { value.expected.buildId = OTHER_BUILD_ID; value.expected.fileName = `draftbound-build-receipt-${OTHER_BUILD_ID}.json`; }, /differs from the explicitly expected build ID/, 'schema');
  expectFailure(value => { value.expected.fileName = `draftbound-build-receipt-${OTHER_BUILD_ID}.json`; }, /file name does not belong/, 'schema');
  expectFailure(value => { value.expected.buildId = 'latest'; }, /expected build ID missing or invalid/, 'schema');
  expectFailure(value => { value.expected.version = '0.3.3'; }, /version 0.3.2 != 0.3.3/, 'schema');
  for (const state of ['running', 'aborted', 'failed', 'partial', undefined]) expectFailure(value => { value.receipt.state = state; }, /not complete/, 'schema');
  expectFailure(value => { value.receipt.schemaVersion = 1; }, /unsupported schema/, 'schema');
  expectFailure(value => { value.receipt.extra = true; }, /unknown receipt shape/, 'schema');
  expectFailure(value => { delete value.receipt.finalCheck; }, /missing: finalCheck/, 'schema');
  expectFailure(value => { value.receipt.completedAt = '2026-10-08T05:00:00.000Z'; }, /timestamps invalid/, 'schema');
  expectFailure(value => { value.receipt.builder.appBuilderLib = '26.16.0'; }, /app-builder-lib 26.15.3/, 'schema');
  expectFailure(value => { value.receipt.source.extraPin = sha256('x'); }, /unknown source pin/, 'source');
  assert.equal(evaluateBuildRunReceipt({ receipt: null, expected: null, measured: null }).status, 'not_run');
  assert.equal(evaluate({ ...validFixture(), receipt: [] }).status, 'failed');
});

test('extra, missing and duplicate artifacts and measurements fail', () => {
  expectFailure(value => { value.receipt.artifacts.push({ ...value.receipt.artifacts[0], target: 'nsis-web' }); }, /unexpected artifact nsis-web\/x64/, 'artifacts');
  expectFailure(value => { value.receipt.artifacts.push({ ...value.receipt.artifacts[0], arch: 'arm64' }); }, /unexpected artifact nsis\/arm64/, 'artifacts');
  expectFailure(value => { value.receipt.artifacts.push({ ...value.receipt.artifacts[0] }); }, /duplicate artifact nsis\/x64/, 'artifacts');
  expectFailure(value => { value.receipt.artifacts.pop(); }, /portable\/x64: artifact missing/, 'artifacts');
  expectFailure(value => { value.measured.artifacts['Extra.exe'] = { sha256: sha256('x'), bytes: 1 }; }, /measured artifact set/, 'artifacts');
  expectFailure(value => { delete value.measured.artifacts['Draftbound-0.3.2-Windows.exe']; }, /measured artifact set/, 'artifacts');
  expectFailure(value => { value.measured.artifacts['Draftbound-0.3.2-Windows.exe'].sha256 = sha256('replaced'); }, /current artifact differs/, 'artifacts');
  expectFailure(value => { value.measured.artifacts = undefined; }, /current artifact measurements missing/, 'artifacts');
  expectFailure(value => { value.receipt.consumptions.push({ target: 'appx', arch: 'x64', payloadId: 'x64-1' }); }, /unexpected consumption/, 'payloadBinding');
  expectFailure(value => { value.receipt.compilations.push({ ...value.receipt.compilations[0] }); }, /duplicate compilation/, 'payloadBinding');
  expectFailure(value => { value.receipt.payloads.push({ ...value.receipt.payloads[0] }); }, /duplicate payload id/, 'payloadBinding');
  expectFailure(value => { value.expected.targets = []; }, /expected target set missing/, 'artifacts');
});

test('forged or wrong builder Base64 SHA-512 fails', () => {
  const hex = sha512('payload');
  assert.equal(decodeBuilderSha512(base64Of(hex)), hex);
  for (const bad of [undefined, '', 'abc', base64Of(hex).replace(/==$/, '='), `${base64Of(hex)}=`, base64Of(hex).slice(0, -3) + 'A==', Buffer.alloc(32).toString('base64')]) {
    assert.equal(decodeBuilderSha512(bad) === hex, false, String(bad));
  }
  expectFailure(value => { value.receipt.payloads[0].builderSha512Base64 = base64Of(sha512('different')); }, /does not decode to the streamed SHA-512/, 'payloadBinding');
  expectFailure(value => { value.receipt.payloads[0].builderSha512Base64 = 'not-base64'; }, /does not decode/, 'payloadBinding');
});

test('a receipt written for another output directory fails', () => {
  expectFailure(value => { value.measured.outputDirectory = 'release/qa-copy'; }, /receipt output release\/0.3.2 != verified release\/qa-copy/, 'outputDirectory');
  expectFailure(value => { value.receipt.outputDirectory = 'dist'; value.measured.outputDirectory = 'dist'; }, /!= standard release\/0.3.2/, 'outputDirectory');
  const isolated = validFixture({ outputDirectory: '../qa/isolated' });
  isolated.expected.outputDirectory = undefined;
  assert.equal(evaluate(isolated).status, 'passed');
});
