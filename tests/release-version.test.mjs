import test from 'node:test';
import assert from 'node:assert/strict';
import version from '../release-version.cjs';
const {releaseVersion,windowsBuildVersion}=version;
test('revision metadata preserves historical versions and exposes corrective releases',()=>{
  assert.equal(releaseVersion({version:'0.3.2'}),'0.3.2');
  assert.equal(windowsBuildVersion({version:'0.3.2'}),'0.3.2.0');
  assert.equal(releaseVersion({version:'0.3.2',draftboundBuildRevision:1}),'0.3.2.1');
  assert.equal(windowsBuildVersion({version:'0.3.2',draftboundBuildRevision:1}),'0.3.2.1');
  assert.equal(releaseVersion({version:'0.3.3',draftboundBuildRevision:0}),'0.3.3');
});
test('invalid metadata cannot produce ambiguous or invalid Windows versions',()=>{
  for(const revision of [null,'1',-1,1.5,65536,NaN,Infinity])assert.throws(()=>releaseVersion({version:'0.3.2',draftboundBuildRevision:revision}));
  for(const base of ['0.3.2.1','0.03.2','0.3.2-beta','65536.1.1','999999999999999999.1.1','v0.3.2'])assert.throws(()=>windowsBuildVersion({version:base}));
});
