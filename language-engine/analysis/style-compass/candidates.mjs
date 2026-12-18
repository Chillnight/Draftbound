// Preference candidates (package M2-S, definition `compass-candidates-1`, EX-ST04, EX-ST05). A candidate is derived from the
// stored signals and exceptions, never stored itself: the same field always gives the same candidates in the same order. It needs
// at least 3 signals of one kind and key from at least 3 different scenes ("independent evidence"). A candidate is only a
// question to the author: confirming it is a separate act, and nothing changes before that.

export const CANDIDATES_DEFINITION_VERSION = 'compass-candidates-1';
export const MIN_SIGNALS = 3;
export const MIN_SCENES = 3;
const SCENE_LIST = 20;

/**
 * The key of a candidate: what dismissing and confirming refer to. A JSON array of its parts, so that no word, however it is written,
 * can make two different candidates one (a separator inside a word would).
 */
export const candidateKeyOf = (kind, key, extra) =>
  JSON.stringify(extra === undefined ? [kind, key] : [kind, key, extra]);

function group(entries, keyOf) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    const found = groups.get(key) ?? { entries: [], scenes: new Set() };
    found.entries.push(entry);
    found.scenes.add(entry.sceneId);
    groups.set(key, found);
  }
  return groups;
}

/**
 * @param {import('./schema.mjs').StyleCompassV1} field
 * @returns {{candidateKey:string, kind:'tolerate'|'replace'|'widen', key:string, to?:string, metricId?:string, register?:string,
 *   evidence:{signals:number, scenes:number, sceneIds:string[]}}[]}
 */
export function deriveCandidates(field) {
  const closed = new Set([
    ...field.dismissed,
    ...field.preferences.map((preference) => preference.from).filter(Boolean),
  ]);
  const found = [];
  const signalGroups = group(field.signals, (s) => candidateKeyOf(s.kind, s.key, s.to));
  for (const [candidateKey, { entries, scenes }] of signalGroups) {
    if (entries.length < MIN_SIGNALS || scenes.size < MIN_SCENES || closed.has(candidateKey)) continue;
    const [first] = entries;
    found.push({
      candidateKey,
      kind: first.kind,
      key: first.key,
      ...(first.to === undefined ? {} : { to: first.to }),
      evidence: { signals: entries.length, scenes: scenes.size, sceneIds: [...scenes].sort().slice(0, SCENE_LIST) },
    });
  }
  // Scene exceptions for one figure and register: the author departed from the observed range in several scenes.
  const departures = field.exceptions
    .filter((e) => e.scopeKind === 'scene' && e.metricId !== '*' && e.register !== '*')
    .map((e) => ({ ...e, sceneId: e.scopeId }));
  for (const [, { entries, scenes }] of group(departures, (e) => `${e.metricId}|${e.register}`)) {
    const [first] = entries;
    const candidateKey = candidateKeyOf('widen', first.metricId, first.register);
    if (scenes.size < MIN_SCENES || closed.has(candidateKey)) continue;
    found.push({
      candidateKey,
      kind: 'widen',
      key: `${first.metricId}|${first.register}`,
      metricId: first.metricId,
      register: first.register,
      evidence: { signals: entries.length, scenes: scenes.size, sceneIds: [...scenes].sort().slice(0, SCENE_LIST) },
    });
  }
  return found.sort((a, b) => (a.candidateKey < b.candidateKey ? -1 : a.candidateKey > b.candidateKey ? 1 : 0));
}
