// Shapes the results of the cluster engine for the protocol: the cluster rows of a list page (`OccurrenceCluster`) and the
// places of a cluster (`OccurrenceRef`). Anchors are cut from the text of the scene when a page is built (quote plus
// context, never an offset in anything durable); only the page that is asked for is shaped.

import { LIMITS } from '../contracts.mjs';
import { captureAnchor, captureOccurrence } from '../anchors.mjs';
import { compareCodeUnits } from '../aggregate.mjs';
import { stableHash } from '../hash.mjs';
import { ALL_CLUSTER_KINDS } from './cluster-kinds.mjs';

/** Display text of a place: the words of the place as written, at most as long as an anchor quote. */
function surface(view, hit) {
  const { index, text } = view;
  return text.slice(index.start[hit.a], Math.min(index.end[hit.b], index.start[hit.a] + LIMITS.anchorQuote));
}

/** A decision as it appears in results: without its time stamp (a result is a function of content, not of the clock). */
function publicDecision(decision) {
  if (!decision) return undefined;
  const { createdAt: _createdAt, ...rest } = decision;
  return rest;
}

/**
 * One row of the cluster list.
 * @param {import('./cluster-engine.mjs').ClusterRecord} record
 * @param {object[]} views the scene views of the run (the order the hits refer to)
 * @returns {import('../contracts.mjs').OccurrenceCluster & object}
 */
export function clusterRow(record, views) {
  const first = record.members[0];
  const view = views[first.v];
  const {
    start: _start,
    end: _end,
    ...anchor
  } = captureAnchor(view.text, view.sceneId, view.index.start[first.a], view.index.end[first.b]);
  const total = record.members.length;
  const reachable = Math.min(total, LIMITS.reachable);
  const row = {
    clusterKey: record.clusterKey,
    clusterId: stableHash([record.clusterKey, anchor]),
    clusterKind: record.kind,
    key: record.key,
    display: surface(view, first),
    occurrences: { total, reachable, truncated: total > reachable },
    scenes: record.scenes,
    source: 'rules',
    confidenceKind: record.confidenceKind,
    kind: record.findingKind ?? 'editorial_hint',
    definitionVersion: record.definitionVersion,
    candidates: [],
  };
  if (record.windowWords !== undefined) row.windowWords = record.windowWords;
  if (record.detail !== undefined) row.detail = record.detail;
  if (record.density !== undefined) row.density = record.density;
  if (record.pinned) row.pinned = true;
  if (record.hidden > 0) row.hidden = record.hidden;
  if (record.decision) row.decision = publicDecision(record.decision);
  return row;
}

/** Places of a cluster, from `offset` on, at most `limit` of them (and none beyond the reachable limit). */
export function clusterPlaces(record, views, offset, limit) {
  const reachable = Math.min(record.members.length, LIMITS.reachable);
  return record.members.slice(offset, Math.min(offset + limit, reachable)).map((hit) => {
    const view = views[hit.v];
    return captureOccurrence(
      view.text,
      view.sceneId,
      view.contentHash,
      view.index.start[hit.a],
      view.index.end[hit.b],
      view.index.sentence[hit.a]
    );
  });
}

/**
 * Order of the list: by number of places (or by key), then by kind in the fixed order, then by key in code unit order.
 * @param {import('./cluster-engine.mjs').ClusterRecord[]} records @param {{by:string, dir:string}} sort
 */
export function sortClusters(records, { by, dir }) {
  const direction = dir === 'asc' ? 1 : -1;
  const kindOf = (record) => ALL_CLUSTER_KINDS.indexOf(record.kind);
  return [...records].sort((a, b) => {
    const primary =
      by === 'key' ? direction * compareCodeUnits(a.key, b.key) : direction * (a.members.length - b.members.length);
    return primary || kindOf(a) - kindOf(b) || compareCodeUnits(a.key, b.key);
  });
}
