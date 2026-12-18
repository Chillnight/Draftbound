// What the caches of the analysis count per stored unit, in bytes of heap. The caches are bounded by these estimates, so an
// estimate that is too low makes its limit useless. The values are calibrated against the measured heap growth, 2026-11-08 (measured/estimated before: list row 1.08, cluster 1.62, hint 2.46, resolver 3.2 in the lane; the test
// `analysis-calibration` measures them again, with a tolerance, and fails when an estimate drifts away from the heap).
export const ESTIMATE = Object.freeze({
  /** A row of a list (word group row with key text, counts and the tuple of form ids). */
  listRow: 220,
  /** A place of a cluster (member of a cluster record). */
  clusterPlace: 66,
  /** A cluster record (key, display text, counts, member list). */
  clusterRecord: 330,
  /** A hint with its anchors and evidence. */
  hint: 1750,
  /**
   * An answer of the resolver: the fixed part of an entry (without the key text) and each alternative reading of an ambiguous
   * form. Since M2-1 the readings are rows of typed tables (12 bytes a form, 8 for an alternative); the value covers what an
   * answer costs in the whole lane (row, key and map entry, the base form text, the entry in the waiting set before it):
   * about 190 bytes per form (key included) were measured at 59,000 forms (stage 1: 389), and about 50 for an alternative whose
   * base form text is new (the cache alone holds about half of the first value; `analysis-calibration` measures both).
   */
  resolverEntry: 175,
  resolverAlternative: 48,
});
