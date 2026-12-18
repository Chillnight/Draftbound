'use strict';

// npm keeps its three-part version; Windows corrective releases add a numeric revision.
function versionParts(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new TypeError('Application metadata is required.');
  const base = metadata.version;
  if (typeof base !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(base)) throw new TypeError('Application version must have three numeric parts.');
  if (base.split('.').some(part => !Number.isSafeInteger(Number(part)) || Number(part) > 65535)) throw new TypeError('Windows version parts must be within 0..65535.');
  const revision = metadata.draftboundBuildRevision === undefined ? 0 : metadata.draftboundBuildRevision;
  if (!Number.isInteger(revision) || revision < 0 || revision > 65535) throw new TypeError('Build revision must be an integer within 0..65535.');
  return {base, revision};
}
function releaseVersion(metadata) {
  const {base, revision} = versionParts(metadata);
  return revision === 0 ? base : `${base}.${revision}`;
}
function windowsBuildVersion(metadata) {
  const {base, revision} = versionParts(metadata);
  return `${base}.${revision}`;
}
module.exports = {releaseVersion, windowsBuildVersion};
