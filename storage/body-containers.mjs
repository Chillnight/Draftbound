// The v3 index maps the first occurrence of each distinct section hash to
// exactly one ordered group. Public catalogs retain the original hashes and IDs.
import { countWords } from '../language-engine/analysis/word-pattern.mjs';
import { expandPrefixGroups, packPrefixes } from '../public/scene-prefix.mjs';
import { packPhrases } from '../public/scene-phrases.mjs';
import { throwIfProjectCapacityError } from './project-capacity.mjs';
import { checkProjectPartStamps } from './project-modules.mjs';
import { MiB, PART_LIMIT, checkedBody, corrupt, decodeJson, keys, opsFor, partBytes, ref, sha384 } from './paged-format.mjs';

const layouts = new WeakMap();
export const containerLayout = catalog => layouts.get(catalog);
const distinct = sections => {
  const seen = new Map();
  for (const section of sections) {
    const first = seen.get(section.hash);
    if (!first) seen.set(section.hash, section);
    else if (['bytes','words','preview','blockCount','textLength'].some(key => first[key] !== section[key])) throw corrupt();
  }
  return [...seen.values()];
};

// Bind the ordered physical graph and the expanded identity together. An
// independently rehashed replacement part cannot satisfy a stale binding.
export function containerBinding({version, projectId, logicalBytes, logicalSha384}, {shell, pages, containers}) {
  return sha384(JSON.stringify(['draftbound-full-containers-v1', projectId, version, logicalBytes, logicalSha384,
    shell, pages, containers]));
}

export function validateDirectory(index, root) {
  if (index.binding !== containerBinding(root, index) || !Array.isArray(index.containers) ||
      !index.containers.length || index.containers.length > 100_000) throw corrupt();
  for (const entry of index.containers) {
    if (!keys(entry, ['part','count']) || !ref(entry.part) || !Number.isSafeInteger(entry.count) ||
        entry.count < 1 || entry.count > 256) throw corrupt();
  }
}

export function attachContainers(catalog, containers) {
  const unique = distinct(catalog.sections);
  const locations = new Map(), groups = [];
  let cursor = 0, packedBytes = 0;
  for (const {part, count} of containers) {
    const entries = unique.slice(cursor, cursor + count);
    if (entries.length !== count || entries.reduce((sum, section) => sum + section.bytes, 0) > PART_LIMIT) throw corrupt();
    const group = {part, entries};
    for (const [index, section] of entries.entries()) locations.set(section.hash, {group, index});
    groups.push(group);
    packedBytes += part.bytes;
    cursor += count;
  }
  if (cursor !== unique.length) throw corrupt();
  const plainBytes = unique.reduce((sum,section) => sum + section.bytes, 0);
  const layout = {locations, groups, packedBytes, plainBytes};
  layouts.set(catalog, layout);
  return layout;
}

// Keep scene boundaries where that does not create one file per paragraph.
// Each group remains small enough for a single verified random read.
function* plan(sections) {
  let group = [], bytes = 0;
  for (const section of distinct(sections)) {
    if (group.length && (bytes + section.bytes > 4 * MiB || group.length >= 256 ||
        bytes >= MiB && section.sceneId !== group.at(-1).sceneId)) {
      yield group;
      group = [];
      bytes = 0;
    }
    group.push(section);
    bytes += section.bytes;
  }
  if (group.length) yield group;
}

function encodeGroup(bodies, entries) {
  const prefix = packPrefixes(bodies);
  if (!prefix) return packPhrases(bodies) ?? {bodies};
  const expanded = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  // A short common introduction can hide much greater repetition inside
  // the paragraphs. Only probe a second codec if the prefix saved little.
  const length = Buffer.byteLength(JSON.stringify(prefix));
  if (length <= expanded / 3) return prefix;
  const phrases = packPhrases(bodies);
  if (phrases && Buffer.byteLength(JSON.stringify(phrases)) < length) return phrases;
  return length < expanded ? prefix : {bodies};
}

export async function writeContainers(write, sections, getBody, previous, options) {
  const result = [];
  for (const entries of plan(sections)) {
    options.signal?.throwIfAborted();
    const count = entries.length;
    const old = previous?.locations.get(entries[0].hash)?.group;
    if (old?.entries.length === count && entries.every((section,i) => section.hash === old.entries[i].hash)) {
      result.push({part:old.part, count});
      continue;
    }
    const bodies = [];
    for (const section of entries) bodies.push(await getBody(section));
    // A single large body may already use every byte of the part limit.
    const group = count === 1 ? bodies[0] :
      {hashes:entries.map(section => section.hash), data:encodeGroup(bodies, entries)};
    result.push({part:await write(group), count});
  }
  return result;
}

async function loadGroup(folder, group, options) {
  const {part, entries} = group;
  const bytes = await partBytes(folder, part, opsFor(options), options);
  if (entries.length === 1) {
    const [section] = entries;
    if (section.hash !== part.sha384 || section.bytes !== part.bytes) throw corrupt();
    return {bodies:[decodeJson(bytes)]};
  }
  const record = decodeJson(bytes);
  if (!keys(record, ['hashes','data']) || !Array.isArray(record.hashes) || record.hashes.length !== entries.length ||
      !entries.every(({hash}, i) => record.hashes[i] === hash)) throw corrupt();
  const {data} = record;
  if (!((keys(data, ['prefix','rows']) || keys(data, ['phrases','rows'])) &&
          Array.isArray(data.rows) && data.rows.length === entries.length) &&
      !(keys(data, ['bodies']) && Array.isArray(data.bodies) && data.bodies.length === entries.length)) throw corrupt();
  return data;
}

function expand(data, onBody) {
  try { return expandPrefixGroups([data], PART_LIMIT, onBody, onBody && countWords); }
  catch (error) {
    throwIfProjectCapacityError(error);
    throw corrupt();
  }
}

function canonicalBytes(blocks, section) {
  const bytes = Buffer.from(JSON.stringify(blocks));
  if (bytes.length !== section.bytes || sha384(bytes) !== section.hash) throw corrupt();
  return bytes;
}

export async function packedSectionBytes(folder, layout, section, options) {
  const location = layout.locations.get(section.hash);
  if (!location) throw corrupt();
  const {group,index} = location;
  const data = await loadGroup(folder, group, options);
  const [blocks] = expand(data.bodies ? {bodies:[data.bodies[index]]} : {...data, rows:[data.rows[index]]});
  return canonicalBytes(blocks, section);
}

function verifySummary(blocks, row, prefix, prefixWords, bytes, section) {
  let length = 2 * (blocks.length - 1), words = 0, preview = '';
  for (let index = 0; index < row.length; index++) {
    const value = row[index], suffix = typeof value === 'string';
    length += blocks[index].runs[0].text.length;
    words += suffix ? prefixWords + countWords(value) : countWords(value[0]);
    // Every accepted prefix is at least 64 units. Do not flatten a rope
    // containing a long paragraph for a 64-unit preview.
    if (preview.length < 64) preview += (index ? '\n\n' : '') + (suffix ? prefix : value[0]).slice(0, 64);
  }
  const end = /[\uD800-\uDBFF]/.test(preview[63] ?? '') ? 63 : 64;
  if (section.bytes !== bytes || section.blockCount !== row.length || section.textLength !== length ||
      section.words !== words || section.preview !== preview.slice(0, end)) throw corrupt();
}

function decodeGroup(data, entries, acceptBytes) {
  const prefixWords = data.prefix ? countWords(data.prefix) : 0;
  const bodies = expand(data, (body, bytes, index, metrics) => {
    const section = entries[index];
    if (data.phrases) {
      if (!metrics || bytes !== section.bytes || body.length !== section.blockCount || metrics.length !== section.textLength ||
          metrics.words !== section.words || metrics.preview !== section.preview) throw corrupt();
    } else if (data.rows) verifySummary(body, data.rows[index], data.prefix, prefixWords, bytes, section);
    let encoded;
    if (data.bodies || acceptBytes) encoded = canonicalBytes(body, section);
    if (data.bodies) checkedBody(encoded, section);
    acceptBytes?.(encoded, index);
  });
  return {data, bodies};
}

// Private worker entry point. The caller acknowledges this batch only after
// the physical group and every expanded body have been verified.
export async function verifyContainerBatch(folder, part, entries, output, options) {
  const sections = entries.map(({section}) => section);
  const data = await loadGroup(folder, {part, entries:sections}, options);
  decodeGroup(data, sections, (bytes,index) => output.set(bytes, entries[index].offset));
}

// A portable digest still covers every expanded byte. Encode the shared part
// of the canonical JSON once, so a walk need not flatten every string first.
function prefixBodyBytes(group, index, section) {
  const {data} = group;
  group.head ??= Buffer.from('{"runs":[{"text":' + JSON.stringify(data.prefix).slice(0, -1));
  const bytes = Buffer.allocUnsafe(section.bytes);
  bytes[0] = 91;
  let offset = 1;
  for (const value of data.rows[index]) {
    if (offset > 1) bytes[offset++] = 44;
    if (typeof value === 'string') {
      offset += group.head.copy(bytes, offset);
      offset += bytes.write(JSON.stringify(value).slice(1) + '}]}', offset);
    } else {
      offset += bytes.write(JSON.stringify({runs:[{text:value[0]}]}), offset);
    }
  }
  if (offset !== bytes.length - 1) throw corrupt();
  bytes[offset] = 93;
  if (sha384(bytes) !== section.hash) throw corrupt();
  return bytes;
}

// Decoding a compact group proves all its plain paragraph shapes and metrics.
// The complete ordered directory was already checked against the root. Full
// reads also recompute each expanded hash and the portable envelope digest.
export function containerReader(folder, layout, options) {
  const tracked = {...options, stamps:options.stamps ?? new Map()};
  let last, value;
  async function blocks(section) {
    const {group, index} = layout.locations.get(section.hash);
    if (last !== group) {
      value = decodeGroup(await loadGroup(folder, group, tracked), group.entries);
      last = group;
    }
    return value.bodies[index];
  }
  return {
    blocks,
    async load(section) {
      const body = await blocks(section);
      return value.data.prefix ? prefixBodyBytes(value, layout.locations.get(section.hash).index, section) : canonicalBytes(body, section);
    },
    decodeBody(_bytes, section) {
      const {group,index} = layout.locations.get(section.hash);
      if (group !== last) throw corrupt();
      return value.bodies[index];
    },
    check:() => checkProjectPartStamps(tracked.stamps),
    async compact() {
      const groups = [], bodies = [];
      // Bound the lookahead by both physical bytes and lane count. Some
      // books mix literal images with highly compressed text.
      for (let cursor = 0; cursor < layout.groups.length;) {
        const batch = [];
        let size = 0;
        do {
          const group = layout.groups[cursor++];
          batch.push(group);
          size += group.part.bytes;
        } while (cursor < layout.groups.length && batch.length < 12 && size + layout.groups[cursor].part.bytes <= PART_LIMIT);
        const data = await Promise.all(batch.map(group => loadGroup(folder, group, tracked)));
        let expanded = 0;
        for (const [index, group] of batch.entries()) {
          const loaded = decodeGroup(data[index], group.entries);
          groups.push(loaded.data);
          bodies.push(...loaded.bodies);
          for (const section of group.entries) expanded += section.bytes - 2;
        }
        // The parent can decode this checked batch while we read subsequent
        // groups. Only a successful final result publishes the dictionary.
        options.stageCompact?.(data, expanded);
      }
      return {groups, bodies};
    },
  };
}
