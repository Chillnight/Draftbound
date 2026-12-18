// W7-GrammatikEngine: Quellidentitaet im Renderer (Owner Paket B, Aufgabe M1-B1; erweitert PG-5 (Paket G)) – vorbehaltlich C0.
// Quellidentitaet nach CONTEXT-DATENVERTRAG.md §1 und CONTEXT-SCHNITTSTELLEN.md §2 Frage 1. Browser- und nodefaehig,
// keine Node-APIs. Die textGeneration je Dokument (scene:<id>) steigt, sobald das Array scene.blocks eine andere
// Identitaet hat (App ersetzt blocks bei jeder Bearbeitung, Undo und Restore). Schreibpfade, die blocks in place
// aendern, melden sich ueber noteWrite (bekannte Szene) bzw. noteWriteAll (unklarer oder projektweiter Pfad, konservativ).
// Ein Zaehler fuer alle Dokumente bleibt innerhalb des Trackers monoton und wird nie wiederverwendet. Kein Inhaltshash.
import { assertSourceIdentity } from './contract.mjs';

const INCARNATION_RX = /^[A-Za-z0-9-]{1,64}$/u;

/** Dokumentkennung einer Szene (CONTEXT-DATENVERTRAG.md §1, documentId = scene:<sceneId>). O(1). */
export function documentIdOf(scene) {
  if (!scene || typeof scene.id !== 'string') throw new TypeError('scene.id erforderlich');
  return `scene:${scene.id}`;
}

function requireReason(reason, name) {
  if (typeof reason !== 'string' || reason.length === 0) throw new TypeError(`${name}: Grund erforderlich`);
}

/**
 * Erzeugt einen Quelltracker. getSessionEpoch liefert die Server-Sitzungs-ID (sessionEpoch), getProjectGeneration den
 * projektweiten Aenderungszaehler; getSavedRevision (optional) die gespeicherte Revision (savedRevision, informativ).
 * Ein Tracker gehoert genau einer projectIncarnation: dispose() beendet ihn, danach wirft jede Methode.
 */
export function createSourceTracker({
  getSessionEpoch,
  getProjectGeneration,
  getSavedRevision = () => null,
  getProjectIncarnation = () => undefined,
} = {}) {
  if (typeof getSessionEpoch !== 'function' || typeof getProjectGeneration !== 'function') {
    throw new TypeError('getSessionEpoch und getProjectGeneration erforderlich');
  }
  if (typeof getProjectIncarnation !== 'function') throw new TypeError('getProjectIncarnation muss eine Funktion sein');
  let epoch;
  let incarnation;
  let counter = 0;
  let disposed = false;
  /** documentId -> { ref: WeakRef auf das blocks-Array oder undefined nach noteWrite, generation } */
  const docs = new Map();

  function alive() {
    if (disposed) throw new Error('source tracker disposed');
  }

  /**
   * Epochen- oder Inkarnationswechsel setzen den Zustand zurueck (CONTEXT-DATENVERTRAG.md §1, §1.3). O(1).
   * projectIncarnation liefert ausschliesslich der Aufrufer (PL-23); der Tracker erzeugt keine eigene.
   */
  function currentState() {
    alive();
    const value = getSessionEpoch();
    const inc = getProjectIncarnation();
    if (inc !== undefined && (typeof inc !== 'string' || !INCARNATION_RX.test(inc)))
      throw new TypeError('source.projectIncarnation');
    if (value !== epoch || inc !== incarnation) {
      epoch = value;
      incarnation = inc;
      docs.clear();
    }
    return { sessionEpoch: value, projectIncarnation: inc };
  }

  /** Textgeneration eines Dokuments: neue blocks-Identitaet oder ein Schreibvermerk ergibt eine neue, groessere Generation. O(1). */
  function generationFor(documentId, blocks) {
    const state = docs.get(documentId);
    const previous = state?.ref?.deref();
    if (state && previous !== undefined && previous === blocks) return state.generation;
    counter += 1;
    docs.set(documentId, { ref: new WeakRef(blocks), generation: counter });
    return counter;
  }

  return {
    /** Unveraenderliche Quellidentitaet einer Szene. O(1). */
    identityFor(project, scene, { paneRef = null, sceneRef } = {}) {
      const { sessionEpoch, projectIncarnation } = currentState();
      const documentId = documentIdOf(scene);
      const textGeneration = generationFor(documentId, scene.blocks);
      const saved = getSavedRevision(project);
      const identity = {
        projectId: project.id,
        sessionEpoch,
        // PL-23 (CONTEXT-DATENVERTRAG §1.1): aus dem Aufrufer uebernommen, nie erfunden. Fehlt sie, bleibt das Feld weg;
        // istQuellidentitaet ist dann false und Befunde zu dieser Identitaet sind nicht anwendbar.
        ...(projectIncarnation !== undefined ? { projectIncarnation } : {}),
        documentId,
        savedRevision: Number.isSafeInteger(saved) && saved >= 0 ? saved : null,
        textGeneration,
        projectGeneration: getProjectGeneration(),
        paneRef,
        spanSystem: 'scene-utf16',
        ...(sceneRef ? { sceneRef } : {}),
      };
      return Object.freeze(assertSourceIdentity(identity));
    },

    /** Ist die Identitaet noch die aktuelle Fassung dieser Szene? (Epoche, Inkarnation, Dokument und Generation). O(1). */
    isCurrent(identity, project, scene) {
      if (!identity || !project || !scene) return false;
      const { sessionEpoch, projectIncarnation } = currentState();
      if (
        identity.sessionEpoch !== sessionEpoch ||
        identity.projectIncarnation !== projectIncarnation ||
        identity.projectId !== project.id
      )
        return false;
      const documentId = documentIdOf(scene);
      if (identity.documentId !== documentId) return false;
      return identity.textGeneration === generationFor(documentId, scene.blocks);
    },

    /** Bekannter Schreibpfad einer Szene: diese Szene erhaelt eine neue Generation, auch bei In-place-Aenderungen. O(1). */
    noteWrite(documentId, reason) {
      alive();
      requireReason(reason, 'noteWrite');
      if (typeof documentId !== 'string' || !documentId.startsWith('scene:') || documentId.length > 210)
        throw new TypeError('noteWrite: documentId');
      counter += 1;
      docs.set(documentId, { ref: undefined, generation: counter });
    },

    /** Unklarer oder projektweiter Schreibpfad: alle Dokumente der Sitzung erhalten neue Generationen (konservativ). */
    noteWriteAll(reason) {
      alive();
      requireReason(reason, 'noteWriteAll');
      docs.clear();
    },

    /** Ende der Projektsitzung (Projektwechsel, Ersetzen, JSON-Wiederherstellung). Danach wirft jede Methode. */
    dispose(reason) {
      alive();
      requireReason(reason, 'dispose');
      disposed = true;
      docs.clear();
    },

    /** Setzt den Zustand zurueck (Projektwechsel, Entladen). Generationen bleiben eindeutig. O(1). */
    reset(reason) {
      alive();
      requireReason(reason, 'reset');
      docs.clear();
    },
  };
}
