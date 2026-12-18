import { randomUUID } from 'node:crypto';
import { requiredCatalogHeadroom } from './memory-governor.mjs';

// Display tokens never grant access to arbitrary paths. Normal project admission
// still checks conversion, locks, recovery and the current storage generation.
export function createLibraryView(getLibrary) {
  const views = new Map();
  const valid = view => view && view.library === getLibrary() && views.get(view.token) === view;
  function response(view) {
    const {projects} = view.snapshot;
    let retryAt = Infinity;
    for (const entry of projects) if (entry.memoryDeferred) {
      retryAt = Math.min(retryAt,requiredCatalogHeadroom(entry.deferredBytes));
    }
    return {listing:view.token,projects,retryAt:Number.isFinite(retryAt)?retryAt:0};
  }
  async function list() {
    const library = getLibrary();
    if (!library) return {projects:[]};
    const view = {token:randomUUID(), library, snapshot:await library.displaySnapshot()};
    if (getLibrary() !== library) throw new Error('Library changed.');
    views.set(view.token,view);
    if (views.size > 4) views.delete(views.keys().next().value);
    return response(view);
  }
  async function retry(token) {
    const view = views.get(token);
    if (!valid(view)) return null;
    if (view.pending) return view.pending;
    if (!view.snapshot.projects.some(entry=>entry.memoryDeferred)) return response(view);
    view.pending = view.library.displaySnapshot(view.snapshot).then(snapshot=>{
      if (!valid(view)) return null;
      view.snapshot = snapshot;
      return response(view);
    }).finally(()=>{view.pending = null;});
    return view.pending;
  }
  async function current(token,id,projectId) {
    const view = views.get(token);
    if (!valid(view) || typeof id !== 'string' || id.length > 255) return false;
    const original = view.snapshot;
    const entry = original.entries.get(id);
    return !!entry && entry.projectId === projectId && await view.library.displayCurrent(original,id) &&
      valid(view) && view.snapshot.entries.get(id) === entry;
  }
  async function chapter(token,id) {
    const view = views.get(token);
    if (!valid(view) || typeof id !== 'string' || !view.snapshot.entries.has(id)) return null;
    const original = view.snapshot;
    const text = await view.library.displayChapter(original,id).catch(()=>null);
    return valid(view) && view.snapshot===original ? text : null;
  }
  return {list,retry,current,chapter};
}
