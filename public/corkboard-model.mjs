export const PROJECT_SCHEMA_WITH_CORKBOARD = 4;

export const CORKBOARD_LIMITS = Object.freeze({
  coordinate: 1_000_000,
  placements: 10_000,
  links: 20_000,
  bytes: 2 * 1024 * 1024,
});

export function corkboardSceneIds(project) {
  const ids = new Set();
  const addChapter = chapter => {
    for (const scene of chapter?.scenes ?? []) ids.add(scene.id);
  };
  for (const chapter of project?.chapters ?? []) addChapter(chapter);
  for (const record of project?.trash ?? []) {
    if (record.type === 'chapter') addChapter(record.item);
    else if (record.type === 'scene') ids.add(record.item.id);
  }
  return ids;
}

const validCoordinate = value => Number.isSafeInteger(value) && Math.abs(value) <= CORKBOARD_LIMITS.coordinate;
const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const invalidLayout = () => new Error('Die Corkboard-Anordnung enthält ungültige Positionen oder Verbindungen.');

export function validateCorkboardLayout(board, validSceneIds) {
  if (!exactKeys(board, ['version', 'placements', 'links']) || board.version !== 1 ||
      !Array.isArray(board.placements) || board.placements.length > CORKBOARD_LIMITS.placements ||
      !Array.isArray(board.links) || board.links.length > CORKBOARD_LIMITS.links) throw invalidLayout();
  const seen = new Set();
  const placements = board.placements.map(placement => {
    if (!exactKeys(placement, ['sceneId', 'x', 'y'])) throw invalidLayout();
    const { sceneId, x, y } = placement;
    if (typeof sceneId !== 'string' || !validSceneIds.has(sceneId) || seen.has(sceneId) ||
        !validCoordinate(x) || !validCoordinate(y)) throw invalidLayout();
    seen.add(sceneId);
    return { sceneId, x, y };
  });
  const connected = new Set();
  const links = board.links.map(link => {
    if (!Array.isArray(link) || link.length !== 2) throw invalidLayout();
    const [start, end] = link;
    if (start === end || !seen.has(start) || !seen.has(end)) throw invalidLayout();
    const ordered = start < end ? [start, end] : [end, start];
    const key = JSON.stringify(ordered);
    if (connected.has(key)) throw invalidLayout();
    connected.add(key);
    return ordered;
  });
  const layout = { version: 1, placements, links };
  if (new TextEncoder().encode(JSON.stringify(layout)).length > CORKBOARD_LIMITS.bytes) throw invalidLayout();
  return layout;
}

export function reconcileCorkboardLayout(board, validSceneIds) {
  if (!board || board.placements.every(({ sceneId }) => validSceneIds.has(sceneId))) return board;
  return {
    version: 1,
    placements: board.placements.filter(({ sceneId }) => validSceneIds.has(sceneId)),
    links: board.links.filter(([start, end]) => validSceneIds.has(start) && validSceneIds.has(end)),
  };
}
