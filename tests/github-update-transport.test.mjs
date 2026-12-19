import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createGitHubAssetRequest } from '../desktop/public-update-transport.mjs';

const version = '0.3.32.1';
const release = 'https://github.com/Chillnight/Draftbound/releases/download/v0.3.32.1/';
const host = 'release-assets.githubusercontent.com';
const asset = '/github-production-release-asset/1501195931/4da99080-b15c-42bb-a087-5922e2954f2e';
const target = 'https://' + host + asset + '?download=one%20file&signature=synthetic';
const redirect = { statusCode: 302, headers: { location: [target], 'set-cookie': ['irrelevant'] } };
const ok = { statusCode: 200, headers: { 'content-length': ['3'] }, body: 'abc' };

function scenario(...responses) {
  const calls = [];
  const request = createGitHubAssetRequest((url, options) => {
    const { statusCode, headers, body, after } = responses[calls.length];
    calls.push({ url: url.href, options });
    const outgoing = new EventEmitter();
    outgoing.end = () => {
      const incoming = Readable.from(body ? [Buffer.from(body)] : []);
      Object.assign(incoming, { statusCode, headersDistinct: headers, complete: true });
      outgoing.emit('response', incoming);
      after?.();
    };
    return outgoing;
  });
  return { request, calls };
}

test('construct a versioned GitHub asset locally and share a single deadline across the CDN hop', async () => {
  for (const kind of ['installer', 'manifest']) {
    const { request, calls } = scenario(redirect, ok);
    const response = await request(version, kind);
    assert.equal(await new Response(response.body).text(), 'abc');
    const filename = kind === 'installer' ? 'Draftbound-0.3.32.1-Setup.exe' : 'latest.json';
    assert.deepEqual(calls.map(call => call.url), [release + filename, target]);
    assert.equal(calls[0].options.signal, calls[1].options.signal);
    for (const { options } of calls) {
      assert.equal(options.method, 'GET');
      assert.deepEqual(options.headers, { Accept: '*/*', 'Accept-Encoding': 'identity' });
    }
  }
  const direct = scenario(ok);
  assert.equal(await new Response((await direct.request(version, 'manifest')).body).text(), 'abc');
  assert.equal(direct.calls.length, 1);
});

test('reject unrecognized release paths and purposes before making any request', async () => {
  const { request, calls } = scenario();
  for (const [label, kind] of [['../other', 'installer'], ['0.3.32.0', 'installer'], ['0.3.32?x', 'manifest'],
    ['v0.3.32', 'manifest'], [version, 'anything'], [version, target]]) {
    await assert.rejects(request(label, kind), { code: 'INVALID_RESPONSE' });
  }
  assert.equal(calls.length, 0);
});

test('only one unambiguous redirect to the official release asset directory is permitted', async () => {
  const invalid = [
    target.replace('https:', 'http:'), target.replace(host, host + '.example.org'),
    target.replace(host, host + ':444'), target.replace(host, 'name@' + host),
    target.replace(host, 'github.com'), target.replace('1501195931', '123'),
    target.replace(asset, '/another/../' + asset), target.replace(asset, asset + '/suffix'),
    target.replace(asset, asset + '%2f'), target.replace(asset, asset + '\\'),
    target.split('?')[0], target + '#data', target + '\n', asset, '//' + host + asset,
    target + ',' + target,
  ];
  for (const location of [[], [target, target], ...invalid.map(value => [value])]) {
    const { request, calls } = scenario({ statusCode: 302, headers: { location } });
    await assert.rejects(request(version, 'installer'), error =>
      error.code === 'INVALID_RESPONSE' && !error.message.includes('synthetic'));
    assert.equal(calls.length, 1);
  }
  for (const statusCode of [301, 303, 307, 308]) {
    const { request, calls } = scenario({ ...redirect, statusCode });
    const response = await request(version, 'installer');
    assert.equal(response.ok, false);
    assert.equal(response.headers.has('location'), false);
    assert.equal(calls.length, 1);
  }
  const second = scenario(redirect, redirect);
  assert.equal((await second.request(version, 'installer')).ok, false);
  assert.equal(second.calls.length, 2);
});

test('aborting at the first response prevents a CDN request', async () => {
  const controller = new AbortController();
  const { request, calls } = scenario({ ...redirect, after: () => controller.abort() });
  await assert.rejects(request(version, 'manifest', { signal: controller.signal }), { code: 'ABORTED' });
  assert.equal(calls.length, 1);
});
