import { CORKBOARD_LIMITS, corkboardSceneIds, reconcileCorkboardLayout, validateCorkboardLayout } from './corkboard-model.mjs';

export const CREATIVE_CORKBOARD_SCHEMA = 5;
export const LEGACY_CREATIVE_LIMITS = Object.freeze({
  boards: 32, nodes: 10_000, edges: 20_000, groups: 1_000, memberships: 10_000,
  bytes: 8 * 1024 * 1024,
});
export const CREATIVE_CORKBOARD_LIMITS = Object.freeze({
  boards: 96, nodes: 30_000, edges: 60_000, groups: 3_000, memberships: 30_000,
  coordinate: 1_000_000, bytes: 24 * 1024 * 1024, title: 240, body: 8_000, edgeLabel: 160,
});

const clone = value => structuredClone(value);
const invalid = (message = 'Invalid creative corkboard data.') => new Error(message);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, required, optional = []) => object(value) &&
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const boundedText = (value, max) => typeof value === 'string' && value.length <= max;
const canonicalId = value => typeof value === 'string' && value.length > 0 && value.length <= 100 && /^[\w-]+$/.test(value);
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const coordinate = value => Number.isSafeInteger(value) && Math.abs(value) <= CREATIVE_CORKBOARD_LIMITS.coordinate;
const hex = value => typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
const colors = value => value === undefined || hex(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sceneNode = node => node.kind === 'reference' && node.ref.owner === 'book' && node.ref.kind === 'scene';
const defaultLegacyEdge = edge => edge.relation === 'association' &&
  (edge.direction === undefined || edge.direction === 'none') && edge.label === undefined && edge.color === undefined &&
  edge.line === undefined && edge.route === undefined;
const endpointKey = (from, to) => from < to ? `${from}:${to}` : `${to}:${from}`;

function graphError() { return invalid('The creative corkboard graph is invalid.'); }

function checkCapacity(resource, used) {
  const limit = CREATIVE_CORKBOARD_LIMITS[resource];
  if (used > limit) throw Object.assign(invalid(`The creative corkboard graph is invalid. Capacity exceeded for ${resource} (${used} / ${limit}).`),
    { code: 'BOARD_CAPACITY', resource, used, limit });
}

export const boardBytes = graph => new TextEncoder().encode(JSON.stringify(graph)).byteLength;

/** Counts persisted items across a validated creative collection, excluding transient scene cards. */
export function boardCollectionUsage(graph) {
  const usage = { boards: graph.boards.length, nodes: 0, edges: 0, groups: 0, memberships: 0, bytes: boardBytes(graph) };
  for (const board of graph.boards) {
    usage.nodes += board.nodes.length;
    usage.edges += board.edges.length;
    usage.groups += board.groups.length;
    for (const group of board.groups) usage.memberships += group.members.length;
  }
  return usage;
}

export function exceedsLegacyBoardCapacity(graph) {
  if (graph?.version !== 2) return false;
  const usage = boardCollectionUsage(graph);
  return Object.entries(LEGACY_CREATIVE_LIMITS).some(([resource, limit]) => usage[resource] > limit);
}

export function validateBoardCollection(graph) {
  if (!exact(graph, ['version', 'nextId', 'boards']) || graph.version !== 2 || !positiveId(graph.nextId) ||
      !Array.isArray(graph.boards) || graph.boards.length < 1) throw graphError();
  checkCapacity('boards', graph.boards.length);
  const ids = new Set();
  let highestId = 0;
  const takeId = id => {
    if (!positiveId(id) || ids.has(id)) throw graphError();
    highestId = Math.max(highestId, id);
    ids.add(id);
  };
  let sceneBoards = 0, nodeCount = 0, edgeCount = 0, groupCount = 0, memberships = 0;
  const normalized = graph.boards.map(board => {
    if (!exact(board, ['id', 'mode', 'title', 'nodes', 'edges', 'groups']) || !['scenes', 'curated'].includes(board.mode) ||
        !boundedText(board.title, CREATIVE_CORKBOARD_LIMITS.title) || !Array.isArray(board.nodes) ||
        !Array.isArray(board.edges) || !Array.isArray(board.groups)) throw graphError();
    takeId(board.id);
    if (board.mode === 'scenes') sceneBoards++;
    nodeCount += board.nodes.length; edgeCount += board.edges.length; groupCount += board.groups.length;
    checkCapacity('nodes', nodeCount);
    checkCapacity('edges', edgeCount);
    checkCapacity('groups', groupCount);
    const nodeIds = new Set();
    const managedScenes = new Set();
    const nodes = board.nodes.map(node => {
      if (!object(node) || !positiveId(node.id) || nodeIds.has(node.id) || !coordinate(node.x) || !coordinate(node.y) ||
          !['local', 'reference'].includes(node.kind)) throw graphError();
      takeId(node.id); nodeIds.add(node.id);
      const optional = ['size', 'locked'];
      if (node.size !== undefined && !['small', 'standard', 'wide'].includes(node.size)) throw graphError();
      if (node.locked !== undefined && typeof node.locked !== 'boolean') throw graphError();
      if (node.kind === 'local') {
        if (!exact(node, ['id', 'x', 'y', 'kind', 'role', 'title', 'body'], [...optional, 'color']) ||
            !['thought', 'question', 'heading'].includes(node.role) || !boundedText(node.title, CREATIVE_CORKBOARD_LIMITS.title) ||
            !boundedText(node.body, CREATIVE_CORKBOARD_LIMITS.body) || !colors(node.color)) throw graphError();
      } else {
        if (!exact(node, ['id', 'x', 'y', 'kind', 'ref'], [...optional, 'managed', 'caption', 'color']) || !object(node.ref) ||
            !['book', 'series'].includes(node.ref.owner) || !canonicalId(node.ref.id) || !canonicalId(node.ref.kind) ||
            (node.ref.owner === 'book' && !['scene', 'chapter', 'note', 'world', 'timeline', 'research', 'relationship'].includes(node.ref.kind)) ||
            (node.ref.owner === 'series' && (!['world'].includes(node.ref.kind) || !canonicalId(node.ref.seriesId))) ||
            (node.managed !== undefined && node.managed !== true) ||
            (node.managed === true && !(board.mode === 'scenes' && node.ref.owner === 'book' && node.ref.kind === 'scene')) ||
            (node.caption !== undefined && !boundedText(node.caption, CREATIVE_CORKBOARD_LIMITS.title)) || !colors(node.color)) throw graphError();
        if (node.managed === true) {
          if (managedScenes.has(node.ref.id)) throw graphError();
          managedScenes.add(node.ref.id);
        }
      }
      return clone(node);
    });
    const pairs = new Set();
    const edges = board.edges.map(edge => {
      if (!exact(edge, ['id', 'from', 'to', 'relation'], ['direction', 'label', 'color', 'line', 'route']) ||
          !positiveId(edge.id) || !nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to ||
          !['association', 'ally', 'enemy', 'influence', 'question'].includes(edge.relation) ||
          (edge.direction !== undefined && !['none', 'forward', 'both'].includes(edge.direction)) ||
          (edge.label !== undefined && !boundedText(edge.label, CREATIVE_CORKBOARD_LIMITS.edgeLabel)) || !colors(edge.color) ||
          (edge.line !== undefined && !['solid', 'dash', 'dot'].includes(edge.line)) ||
          (edge.route !== undefined && !['straight', 'horizontal-first', 'vertical-first'].includes(edge.route))) throw graphError();
      takeId(edge.id);
      const key = endpointKey(edge.from, edge.to);
      if (pairs.has(key)) throw graphError(); pairs.add(key);
      return clone(edge);
    });
    const grouped = new Set();
    const groups = board.groups.map(group => {
      if (!exact(group, ['id', 'name', 'members'], ['locked', 'color']) || !positiveId(group.id) ||
          !boundedText(group.name, CREATIVE_CORKBOARD_LIMITS.title) || !Array.isArray(group.members) || group.members.length < 2 ||
          (group.locked !== undefined && typeof group.locked !== 'boolean') || !colors(group.color)) throw graphError();
      takeId(group.id);
      const members = group.members.slice();
      if (new Set(members).size !== members.length || members.some(id => !nodeIds.has(id) || grouped.has(id))) throw graphError();
      for (const id of members) grouped.add(id);
      memberships += members.length;
      return { ...clone(group), members };
    });
    return { ...board, nodes, edges, groups };
  });
  if (sceneBoards !== 1 || graph.nextId <= highestId) throw graphError();
  checkCapacity('memberships', memberships);
  const result = { version: 2, nextId: graph.nextId, boards: normalized };
  checkCapacity('bytes', boardBytes(result));
  return result;
}

function emptyCollection() { return { version: 2, nextId: 2, boards: [{ id: 1, mode: 'scenes', title: 'Scene board', nodes: [], edges: [], groups: [] }] }; }

export function readBoardCollection(project) {
  const stored = project?.workspace?.corkboard;
  if (project?.schemaVersion === CREATIVE_CORKBOARD_SCHEMA || stored?.version === 2) return validateBoardCollection(stored);
  if (!stored) return emptyCollection();
  const validScenes = corkboardSceneIds(project);
  const legacy = validateCorkboardLayout(stored, validScenes);
  const nodes = legacy.placements.map((placement, index) => ({ id: index + 2, x: placement.x, y: placement.y, kind: 'reference', managed: true,
    ref: { owner: 'book', kind: 'scene', id: placement.sceneId } }));
  const byScene = new Map(nodes.map(node => [node.ref.id, node.id]));
  let nextId = nodes.length + 2;
  const edges = legacy.links.map(([left, right]) => ({ id: nextId++, from: byScene.get(left), to: byScene.get(right), relation: 'association' }));
  return validateBoardCollection({ version: 2, nextId, boards: [{ id: 1, mode: 'scenes', title: 'Scene board', nodes, edges, groups: [] }] });
}

// A new strip keeps the original grid intact when another row would be off the board.
// The editor and output projection must agree on every unplaced scene.
export function virtualScenePosition(starter, index, chapterRow) {
  const columns = starter ? 4 : 3;
  const row = (starter ? chapterRow : 0) + Math.floor(index / columns);
  const rows = Math.floor(CREATIVE_CORKBOARD_LIMITS.coordinate / 360) + 1;
  const strip = Math.floor(row / rows);
  return {
    x: (starter ? 0 : 1700) + (strip * (columns + 1) + index % columns) * 340,
    y: (starter ? 0 : -120) + (row % rows) * 360,
  };
}

export function encodeLegacyBoard(graph) {
  const candidate = validateBoardCollection(graph);
  if (candidate.boards.length !== 1) return null;
  const [board] = candidate.boards;
  if (board.mode !== 'scenes' || board.title !== 'Scene board' || board.groups.length || board.nodes.some(node => !sceneNode(node) || node.managed !== true ||
      node.size !== undefined || node.locked !== undefined || node.caption !== undefined || node.color !== undefined) ||
      board.edges.some(edge => !defaultLegacyEdge(edge))) return null;
  if (board.nodes.length > CORKBOARD_LIMITS.placements || board.edges.length > CORKBOARD_LIMITS.links) return null;
  const byNode = new Map(board.nodes.map(node => [node.id, node.ref.id]));
  const legacy = { version: 1,
    placements: board.nodes.map(node => ({ sceneId: node.ref.id, x: node.x, y: node.y })),
    links: board.edges.map(edge => [byNode.get(edge.from), byNode.get(edge.to)].sort()),
  };
  if (boardBytes(legacy) > CORKBOARD_LIMITS.bytes) return null;
  return validateCorkboardLayout(legacy, new Set(byNode.values()));
}

export function requiredBoardSchema(workspace) {
  const board = workspace?.corkboard;
  if (board?.version === 2) return CREATIVE_CORKBOARD_SCHEMA;
  if (board?.version === 1) return 4;
  return 3;
}

export function reconcileBoardCollection(graph, sceneIds) {
  const valid = sceneIds instanceof Set ? sceneIds : new Set(sceneIds ?? []);
  const next = validateBoardCollection(graph);
  let pruned = false;
  for (const board of next.boards) {
    const gone = new Set(board.nodes.filter(node => node.managed === true && !valid.has(node.ref.id)).map(node => node.id));
    if (!gone.size) continue;
    pruned = true;
    board.nodes = board.nodes.filter(node => !gone.has(node.id));
    board.edges = board.edges.filter(edge => !gone.has(edge.from) && !gone.has(edge.to));
    board.groups = board.groups.map(group => ({ ...group, members: group.members.filter(id => !gone.has(id)) })).filter(group => group.members.length >= 2);
  }
  return pruned ? validateBoardCollection(next) : graph;
}

export function corkboardRemovalImpact(layout, remainingSceneIds) {
  if (!layout) return { placements: 0, links: 0 };
  if (layout.version === 1) {
    const after = reconcileCorkboardLayout(layout, remainingSceneIds);
    return { placements: layout.placements.length - after.placements.length, links: layout.links.length - after.links.length };
  }
  const after = reconcileBoardCollection(layout, remainingSceneIds);
  // Only the system-owned Scene board can have managed placements.
  const previousBoard = layout.boards.find(board => board.mode === 'scenes');
  const remainingBoard = after.boards.find(board => board.mode === 'scenes');
  return { placements: previousBoard.nodes.length - remainingBoard.nodes.length, links: previousBoard.edges.length - remainingBoard.edges.length };
}

export function remapBoardSeries(graph, fromId, toId) {
  if (!canonicalId(fromId) || !canonicalId(toId)) throw graphError();
  const next = validateBoardCollection(graph);
  for (const board of next.boards) for (const node of board.nodes) {
    if (node.kind === 'reference' && node.ref.owner === 'series' && node.ref.seriesId === fromId) node.ref.seriesId = toId;
  }
  return validateBoardCollection(next);
}

export function applyBoardInverse(graph, inverse) {
  const current = validateBoardCollection(graph);
  if (!exact(inverse, ['kind', 'graph', 'highWater']) || inverse.kind !== 'restore-graph' || !positiveId(inverse.highWater)) throw graphError();
  const restored = validateBoardCollection(inverse.graph);
  restored.nextId = Math.max(current.nextId, inverse.highWater);
  return validateBoardCollection(restored);
}

function alloc(graph) {
  const id = graph.nextId++;
  if (!positiveId(graph.nextId)) throw graphError();
  return id;
}
function boardFor(graph, id) { const board = graph.boards.find(item => item.id === id); if (!board) throw invalid('Board no longer exists.'); return board; }
function groupForNode(board, id) { return board.groups.find(group => group.members.includes(id)); }
function assertMovable(board, ids) {
  const nodes = new Map(board.nodes.map(node => [node.id, node]));
  const lockedMembers = new Set(board.groups.flatMap(group => group.locked ? group.members : []));
  for (const id of ids) {
    const node = nodes.get(id);
    if (!node) throw invalid('A selected node no longer exists.');
    if (node.locked || lockedMembers.has(id)) throw invalid('Unlock the selected node or its group first.');
  }
  return nodes;
}
function cleanupGroups(board) {
  const alive = new Set(board.nodes.map(node => node.id));
  board.groups = board.groups.map(group => ({ ...group, members: group.members.filter(id => alive.has(id)) })).filter(group => group.members.length >= 2);
}
function nodePairExists(board, from, to) { const key = endpointKey(from, to); return board.edges.some(edge => endpointKey(edge.from, edge.to) === key); }

export function prepareBoardCommand(graph, command) {
  const before = validateBoardCollection(graph);
  if (!object(command) || typeof command.kind !== 'string') throw invalid('Invalid board command.');
  const next = clone(before), kind = command.kind, args = command.args ?? {};
  let board = command.boardId === undefined ? null : boardFor(next, command.boardId);
  const touched = new Set();
  const touch = (...ids) => ids.filter(positiveId).forEach(id => touched.add(id));
  const addNode = (target, raw, reference = false) => {
    if (!object(raw) || !coordinate(raw.x) || !coordinate(raw.y)) throw invalid('Invalid node position.');
    const id = alloc(next), node = { ...clone(raw), id, kind: reference ? 'reference' : 'local' };
    delete node.id;
    const allocated = { id, ...node };
    target.nodes.push(allocated); touch(id); return allocated;
  };
  switch (kind) {
    case 'insert-node':
    case 'insert-local':
      if (!board) throw invalid('A target board is required.');
      addNode(board, args.node); break;
    case 'pin-reference':
    case 'insert-reference': {
      if (!board || !object(args.ref) || !canonicalId(args.ref.id) || !canonicalId(args.ref.kind) || !coordinate(args.x) || !coordinate(args.y)) throw invalid('Invalid source reference.');
      const isScene = args.ref.owner === 'book' && args.ref.kind === 'scene';
      if (board.mode === 'scenes' && isScene && args.managed !== false) {
        const existing = board.nodes.find(node => node.managed === true && sceneNode(node) && node.ref.id === args.ref.id);
        if (existing) return { graph: before, inverse: null, touchedIds: [], allocatedThrough: before.nextId - 1, changed: false, revealNodeId: existing.id };
      }
      const ref = clone(args.ref);
      addNode(board, { x: args.x, y: args.y, ref, ...(args.managed === true && isScene && board.mode === 'scenes' ? { managed: true } : {}),
        ...(args.caption === undefined ? {} : { caption: args.caption }), ...(args.color === undefined ? {} : { color: args.color }),
        ...(args.size === undefined ? {} : { size: args.size }) }, true);
      break;
    }
    case 'move-nodes': {
      if (!board || !Array.isArray(args.nodeIds) || !args.nodeIds.length || !Number.isSafeInteger(args.dx) || !Number.isSafeInteger(args.dy)) throw invalid('Invalid node movement.');
      const ids = new Set(args.nodeIds), nodes = assertMovable(board, ids);
      for (const id of ids) { const node = nodes.get(id); node.x += args.dx; node.y += args.dy; if (!coordinate(node.x) || !coordinate(node.y)) throw invalid('The move exceeds board limits.'); touch(id); }
      for (const group of board.groups) if (group.members.every(id => ids.has(id))) touch(group.id);
      break;
    }
    case 'restack-nodes': {
      if (!board || !Array.isArray(args.nodeIds) || !args.nodeIds.length || !['front', 'back'].includes(args.to ?? 'front')) throw invalid('Invalid restack command.');
      const moving = new Set(args.nodeIds); if (moving.size !== args.nodeIds.length || args.nodeIds.some(id => !board.nodes.some(node => node.id === id))) throw invalid('Invalid restack selection.');
      const selected = board.nodes.filter(node => moving.has(node.id)); board.nodes = board.nodes.filter(node => !moving.has(node.id));
      const index = args.to === 'back' ? 0 : board.nodes.length; board.nodes.splice(index, 0, ...selected); touch(...args.nodeIds); break;
    }
    case 'update-node': {
      if (!board || !positiveId(args.nodeId) || !object(args.patch) || Object.hasOwn(args.patch, 'id') || Object.hasOwn(args.patch, 'kind')) throw invalid('Invalid node update.');
      const node = board.nodes.find(item => item.id === args.nodeId); if (!node) throw invalid('Node no longer exists.');
      const group = groupForNode(board, node.id); if (group?.locked && (Object.hasOwn(args.patch, 'x') || Object.hasOwn(args.patch, 'y'))) throw invalid('Unlock the selected group first.');
      Object.assign(node, clone(args.patch)); touch(node.id); break;
    }
    case 'remove-nodes': {
      if (!board || !Array.isArray(args.nodeIds) || !args.nodeIds.length) throw invalid('Invalid node removal.');
      const ids = [...new Set(args.nodeIds)]; assertMovable(board, ids); const remove = new Set(ids);
      board.nodes = board.nodes.filter(node => !remove.has(node.id)); board.edges = board.edges.filter(edge => !remove.has(edge.from) && !remove.has(edge.to));
      cleanupGroups(board); touch(...ids); break;
    }
    case 'connect-edges':
    case 'connect-batch': {
      if (!board || !Array.isArray(args.edges) || args.edges.length > 100 || args.edges.some(edge => !object(edge) || Object.hasOwn(edge, 'id'))) throw invalid('A connection batch must contain at most 100 valid edges.');
      const candidates = args.edges.filter(edge => !nodePairExists(board, edge.from, edge.to));
      checkCapacity('edges', next.boards.reduce((sum, entry) => sum + entry.edges.length, candidates.length));
      for (const edge of candidates) {
        const id = alloc(next), { from, to } = edge;
        const created = { id, from, to, relation: edge.relation ?? 'association' };
        for (const key of ['direction', 'label', 'color', 'line', 'route']) if (edge[key] !== undefined) created[key] = edge[key];
        board.edges.push(created); touch(id, from, to);
      }
      break;
    }
    case 'update-edge': {
      if (!board || !positiveId(args.edgeId) || !object(args.patch) || Object.hasOwn(args.patch, 'id')) throw invalid('Invalid edge update.');
      const edge = board.edges.find(item => item.id === args.edgeId); if (!edge) throw invalid('Connection no longer exists.');
      if (args.patch.from !== undefined || args.patch.to !== undefined) {
        const from = args.patch.from ?? edge.from, to = args.patch.to ?? edge.to;
        if (!board.nodes.some(node => node.id === from) || !board.nodes.some(node => node.id === to) || from === to ||
            board.edges.some(item => item.id !== edge.id && endpointKey(item.from, item.to) === endpointKey(from, to))) throw invalid('The connection endpoints are invalid or already connected.');
      }
      Object.assign(edge, clone(args.patch)); touch(edge.id); break;
    }
    case 'remove-edges': {
      if (!board || !Array.isArray(args.edgeIds) || !args.edgeIds.length || new Set(args.edgeIds).size !== args.edgeIds.length ||
          args.edgeIds.some(id => !board.edges.some(edge => edge.id === id))) throw invalid('Invalid connection removal.');
      const remove = new Set(args.edgeIds); board.edges = board.edges.filter(edge => !remove.has(edge.id)); touch(...remove); break;
    }
    case 'merge-groups': {
      if (!board || !positiveId(args.targetGroupId) || !Array.isArray(args.sourceGroupIds) || !args.sourceGroupIds.length ||
          !args.sourceGroupIds.every(positiveId)) throw invalid('Choose at least two groups.');
      const sources = new Set(args.sourceGroupIds);
      const target = board.groups.find(group => group.id === args.targetGroupId);
      const merged = board.groups.filter(group => sources.has(group.id));
      if (!target || sources.has(target.id) || sources.size !== args.sourceGroupIds.length || merged.length !== sources.size)
        throw invalid('Choose distinct groups on the same board.');
      const members = [target, ...merged].flatMap(group => group.members);
      assertMovable(board, members);
      target.members = members;
      board.groups = board.groups.filter(group => !sources.has(group.id));
      touch(target.id, ...sources, ...members);
      break;
    }
    case 'regroup-nodes':
    case 'create-group': {
      if (!board || !Array.isArray(args.nodeIds) || new Set(args.nodeIds).size !== args.nodeIds.length || args.nodeIds.length < 2)
        throw invalid('A group needs at least two ungrouped nodes.');
      const chosen = new Set(args.nodeIds);
      if (board.nodes.filter(node => chosen.has(node.id)).length !== chosen.size) throw invalid('A selected node no longer exists.');
      for (const group of board.groups) {
        if (!group.members.some(id => chosen.has(id))) continue;
        if (kind !== 'regroup-nodes') throw invalid('A group needs at least two ungrouped nodes.');
        if (group.locked) throw invalid('Unlock the group before changing membership.');
        group.members = group.members.filter(id => !chosen.has(id));
        touch(group.id);
      }
      board.groups = board.groups.filter(group => group.members.length >= 2);
      const id = alloc(next), group = { id, name: args.name ?? '', members: args.nodeIds.slice(), ...(args.color === undefined ? {} : { color: args.color }) };
      board.groups.push(group); touch(id, ...args.nodeIds); break;
    }
    case 'update-group': {
      if (!board || !positiveId(args.groupId) || !object(args.patch) || Object.hasOwn(args.patch, 'id')) throw invalid('Invalid group update.');
      const group = board.groups.find(item => item.id === args.groupId); if (!group) throw invalid('Group no longer exists.');
      if (group.locked && Object.hasOwn(args.patch, 'members')) throw invalid('Unlock the group before changing membership.');
      Object.assign(group, clone(args.patch)); touch(group.id); break;
    }
    case 'ungroup': {
      if (!board || !positiveId(args.groupId)) throw invalid('Invalid group removal.');
      const index = board.groups.findIndex(item => item.id === args.groupId); if (index < 0) throw invalid('Group no longer exists.');
      if (board.groups[index].locked) throw invalid('Unlock the group before removing it.');
      board.groups.splice(index, 1); touch(args.groupId); break;
    }
    case 'lock': {
      if (!board || !Array.isArray(args.nodeIds)) throw invalid('Invalid lock command.');
      for (const id of args.nodeIds) { const node = board.nodes.find(item => item.id === id); if (!node) throw invalid('Node no longer exists.'); node.locked = args.locked === true; touch(id); }
      for (const id of args.groupIds ?? []) { const group = board.groups.find(item => item.id === id); if (!group) throw invalid('Group no longer exists.'); group.locked = args.locked === true; touch(id); }
      break;
    }
    case 'new-board': {
      checkCapacity('boards', next.boards.length + 1);
      const id = alloc(next), template = args.template ?? 'blank';
      if (!['blank', 'mind-map', 'relationship-map'].includes(template)) throw invalid('Unknown board template.');
      const title = args.title ?? (template === 'mind-map' ? 'Mind map' : template === 'relationship-map' ? 'Relationship map' : 'New board');
      next.boards.push({ id, mode: 'curated', title, nodes: [], edges: [], groups: [] }); touch(id); break;
    }
    case 'rename-board':
      if (!board || !boundedText(args.title, CREATIVE_CORKBOARD_LIMITS.title)) throw invalid('Invalid board title.');
      board.title = args.title; touch(board.id); break;
    case 'duplicate-board': {
      if (!board) throw graphError();
      checkCapacity('boards', next.boards.length + 1);
      const source = board, idMap = new Map([[source.id, alloc(next)]]);
      for (const record of [...source.nodes, ...source.edges, ...source.groups]) idMap.set(record.id, alloc(next));
      const copy = { id: idMap.get(source.id), mode: 'curated', title: args.title ?? `${source.title.slice(0, 235)} copy`, nodes: [], edges: [], groups: [] };
      copy.nodes = source.nodes.map(node => { const item = { ...clone(node), id: idMap.get(node.id) }; delete item.managed; return item; });
      copy.edges = source.edges.map(edge => ({ ...clone(edge), id: idMap.get(edge.id), from: idMap.get(edge.from), to: idMap.get(edge.to) }));
      copy.groups = source.groups.map(group => ({ ...clone(group), id: idMap.get(group.id), members: group.members.map(id => idMap.get(id)) }));
      next.boards.push(copy); touch(copy.id, ...idMap.values()); break;
    }
    case 'delete-board':
      if (!board || board.mode === 'scenes') throw invalid('The built-in Scene board cannot be deleted.');
      next.boards = next.boards.filter(item => item.id !== board.id); touch(board.id); break;
    case 'duplicate-nodes': {
      if (!board || !Array.isArray(args.nodeIds) || !args.nodeIds.length) throw invalid('Invalid duplicate selection.');
      const selected = new Set(args.nodeIds), originals = board.nodes.filter(node => selected.has(node.id));
      if (originals.length !== selected.size) throw invalid('A selected node no longer exists.');
      const idMap = new Map(originals.map(node => [node.id, alloc(next)]));
      const copies = originals.map(node => {
        const copy = { ...clone(node), id: idMap.get(node.id), x: node.x + (args.dx ?? 32), y: node.y + (args.dy ?? 32) };
        delete copy.locked; delete copy.managed;
        if (!coordinate(copy.x) || !coordinate(copy.y)) throw invalid('The duplicate exceeds board limits.');
        return copy;
      });
      const edges = board.edges.filter(edge => selected.has(edge.from) && selected.has(edge.to)).map(edge => ({ ...clone(edge), id: alloc(next), from: idMap.get(edge.from), to: idMap.get(edge.to) }));
      const groups = board.groups.filter(group => group.members.every(id => selected.has(id))).map(group => ({ ...clone(group), id: alloc(next), members: group.members.map(id => idMap.get(id)), locked: false }));
      board.nodes.push(...copies); board.edges.push(...edges); board.groups.push(...groups); touch(...idMap.values(), ...edges.map(edge => edge.id), ...groups.map(group => group.id)); break;
    }
    default: throw invalid(`Unsupported board command: ${kind}`);
  }
  const after = validateBoardCollection(next);
  if (same(before, after)) return { graph: before, inverse: null, touchedIds: [], allocatedThrough: before.nextId - 1, changed: false };
  return { graph: after, inverse: { kind: 'restore-graph', graph: before, highWater: after.nextId }, touchedIds: [...touched], allocatedThrough: after.nextId - 1, changed: true };
}
