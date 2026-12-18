import path from 'node:path';
import { assertRecoveryResolved, assertSectionProjectReady } from '../storage/conversion-inspect.mjs';
import { assertNoPendingConversion } from '../storage/conversion-transaction.mjs';
import { recoverCorkboardActivation } from '../storage/corkboard-activation.mjs';
import { acquireWriterLock } from '../storage/ownership.mjs';
import { abandonPagedIntent, readPagedCatalog, readPagedSection, protectPagedProject, resumePagedProject, commitPagedProject,
  transformPagedProject, restorePagedRevision, copyPagedProject } from '../storage/paged-project.mjs';
import { transformSelectionFormat } from '../public/manuscript-selection-format.mjs';
import { compactListTail } from '../public/section-list.mjs';
import { createManuscript, exportManuscript, manuscriptText, sectionText } from './paged-files.mjs';

const conflict = () => Object.assign(new Error('Der Manuskriptstand hat sich geändert.'), {code: 'E_STORAGE_CONFLICT'});
const invalid = () => new Error('Ungültiger Manuskriptvorgang.');

function format(blocks, setters) {
  if (!setters || !Object.keys(setters).length || Object.values(setters).includes(undefined)) throw invalid();
  const result = transformSelectionFormat(blocks, {
    start: {index: 0, offset: 0}, end: {index: blocks.length - 1, offset: sectionText([blocks.at(-1)]).length},
    paragraphIndices: blocks.map((_, index) => index),
  }, setters);
  if (!result) throw invalid();
  return result.changed ? result.afterBlocks : undefined;
}

async function find(directory, opened, {query, limit = 200}, signal) {
  if (typeof query !== 'string' || !query.length || query.length > 2000 || /[\r\n]/u.test(query) ||
      !Number.isSafeInteger(limit) || limit < 1) throw invalid();
  const pattern = new RegExp(query.replace(/[.*+?^\x24{}()|[\]\\]/gu, '\\$&'), 'giu');
  const results = [];
  for (const {id, sceneId} of opened.catalog.sections) {
    signal?.throwIfAborted();
    const {blocks} = await readPagedSection(directory, opened, id, {signal});
    for (const match of sectionText(blocks).matchAll(pattern)) {
      results.push({id, sceneId, offset: match.index, length: match[0].length});
      if (results.length >= Math.min(limit, 2000)) return results;
    }
  }
  return results;
}

// One instance per modal window, confined to its own worker. Only session roots authorize undo.
export function createPagedSession(progress) {
  let directory, opened, lock, pending, protectionDue = false;
  const roots = new Map();
  const listTails = new Map();
  const onVerifiedBlocks = (hash, blocks) => {
    if (!listTails.has(hash)) listTails.set(hash, compactListTail(blocks));
  };
  function accept(next) {
    opened = next;
    protectionDue = !!next.recoveryPending;
    roots.set(next.catalog.rootHash, next.physicalText);
    // Derived presentation hints stay out of both the immutable index and the text codec.
    const active = new Set();
    const sections = next.catalog.sections.map(section => {
      active.add(section.hash);
      const listTail = listTails.get(section.hash);
      return listTail ? {...section, listTail} : section;
    });
    for (const hash of listTails.keys()) if (!active.has(hash)) listTails.delete(hash);
    return {...next.catalog, sections};
  }
  async function run(method, args, signal, maxCatalogBytes) {
    if (method === 'release') {
      await lock?.release();
      lock = opened = null;
      roots.clear();
      listTails.clear();
      return;
    }
    if (method === 'init' && !lock) {
      progress?.('prepare');
      directory = args.action === 'open' ? args.source : await createManuscript(args, signal, progress);
      progress?.('protect');
      const base = await readPagedCatalog(directory, {signal, includeFull:true, maxCatalogBytes});
      if (!base || (args.requireFull && base.catalog.profile !== 'full')) throw invalid();
      lock = await acquireWriterLock(directory, args.owner);
      if (base.catalog.profile === 'full') {
        const file = path.join(directory, 'project.json');
        await assertNoPendingConversion(directory);
        await assertSectionProjectReady(directory, args.root, base.catalog, signal);
        await assertRecoveryResolved(args.recoveryRoot, base.catalog.projectId, file, signal, args.owner);
        await recoverCorkboardActivation(file);
      }
      ({pending} = await protectPagedProject(directory, base, {lock, signal, onVerifiedBlocks, maxCatalogBytes}));
      const catalog = accept(base);
      return pending ? {pending} : {catalog, directory};
    }
    if (!opened || !lock) throw invalid();
    const options = {lock, signal, onVerifiedBlocks, maxCatalogBytes};
    if (pending) {
      if (method !== 'resume' || pending.rootHash !== args.rootHash) throw conflict();
      const next = await resumePagedProject(directory, opened, pending.rootHash, options);
      pending = null;
      return {catalog: accept(next), directory};
    }
    if (method === 'finish') {
      await abandonPagedIntent(directory, opened, options);
      return;
    }
    if (args?.rootHash !== opened.catalog.rootHash) throw conflict();
    if (method === 'read') return readPagedSection(directory, opened, args.id, options);
    if (method === 'find') return find(directory, opened, args, signal);
    if (method === 'export') return exportManuscript(directory, opened, args.filename, signal);
    if (method === 'copy-all') {
      let text = '';
      for await (const chunk of manuscriptText(directory, opened, signal)) {
        if (text.length + chunk.length > 4 * 1024 ** 2) throw invalid();
        text += chunk;
      }
      return text;
    }
    if (protectionDue) {
      if ((await protectPagedProject(directory, opened, options)).pending) throw conflict();
      protectionDue = false;
    }
    if (method === 'snapshot') {
      if (opened.catalog.profile === 'full') throw invalid();
      await copyPagedProject(directory, opened, args.destination, options);
      return true;
    }
    if (method === 'commit') return accept(await commitPagedProject(directory, opened, args, options));
    if (method === 'format') return accept(await transformPagedProject(directory, opened, blocks => format(blocks, args.setters), options));
    if (method === 'restore' && roots.has(args.targetHash))
      return accept(await restorePagedRevision(directory, opened, roots.get(args.targetHash), options));
    throw invalid();
  }
  return {run};
}
