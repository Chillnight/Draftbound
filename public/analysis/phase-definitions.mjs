import {
  labelProblemOf,
  rangeProblemOf,
  resolveFigurePhases,
} from '../../language-engine/analysis/speakers/phase-model.mjs';

/** Read and edit the stored phase definitions against the current book's chapter order. */
export class PhaseDefinitions {
  #store;
  #directory;
  #project;

  constructor(store, directory, project) {
    this.#store = store;
    this.#directory = directory;
    this.#project = project;
  }

  get isLocked() {
    return this.#store.isLocked;
  }

  #trashedChapterIds() {
    return new Set(
      (this.#project()?.trash ?? []).filter((record) => record?.type === 'chapter').map((record) => record.targetId)
    );
  }

  entries(figure) {
    if (figure === null || this.isLocked) return [];
    const { phases } = this.#store.value();
    return resolveFigurePhases(phases, figure, this.#directory().chapters, this.#trashedChapterIds());
  }

  #rangeProblem(worldId, phaseId, from, to) {
    return rangeProblemOf({
      phases: this.#store.value().phases,
      worldId,
      phaseId,
      from,
      to,
      chapters: this.#directory().chapters,
      trashed: this.#trashedChapterIds(),
    });
  }

  add(figure, { label, from, to }) {
    if (figure === null) return { code: 'no-figure' };
    const text = String(label).trim();
    const labelProblem = labelProblemOf(text);
    if (labelProblem !== null) return { code: `label-${labelProblem}` };
    const problem = this.#rangeProblem(figure, null, from, to);
    if (problem !== null) return problem;
    this.#store.addPhase(figure, text, from, to);
    return null;
  }

  rename(id, label) {
    const text = String(label).trim();
    const problem = labelProblemOf(text);
    if (problem !== null) return { code: `label-${problem}` };
    return this.#store.renamePhase(id, text) ? null : { code: 'unknown' };
  }

  setRange(figure, id, from, to) {
    const problem = this.#rangeProblem(figure, id, from, to);
    if (problem !== null) return problem;
    return this.#store.setPhaseRange(id, from, to) ? null : { code: 'unknown' };
  }

  remove(id) {
    return this.#store.removePhase(id);
  }
}
