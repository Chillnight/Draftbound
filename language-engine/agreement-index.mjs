// A form with missing features remains possible counterevidence when no
// explicit feature rules it out as a third-person finite form.
function couldMatch(form, { number, person = 'third', mood = 'indicative', tense } = {}) {
  if (form.finite === false) return false;
  if (form.number !== undefined && form.number !== number) return false;
  if (form.person !== undefined && form.person !== person) return false;
  if (form.mood !== undefined && form.mood !== mood) return false;
  if (tense !== undefined && form.tense !== undefined && form.tense !== tense) return false;
  return true;
}
function isComplete(form) {
  return form.number !== undefined && form.person !== undefined && form.mood !== undefined && form.tense !== undefined;
}

// Keep every potentially applicable source analysis and target. Partial
// analyses block a confident choice unless an explicit feature rules them out.
export function buildVerbAgreementIndex(records) {
  const index = new Map();
  for (const item of records) {
    if (item.pos !== 'verb') continue;
    for (const form of item.forms) {
      if (!couldMatch(form, { number: 'singular' })) continue;
      let targets = [];
      if (isComplete(form)) {
        let unresolvedTarget = false;
        for (const other of item.forms) {
          if (other === form || !couldMatch(other, { number: 'plural', tense: form.tense })) continue;
          if (!isComplete(other)) {
            unresolvedTarget = true;
            continue;
          }
          targets.push(other.surface);
        }
        if (unresolvedTarget) targets = [];
      }
      if (!index.has(form.surface)) index.set(form.surface, []);
      index.get(form.surface).push({ id: item.id, regions: [...item.regions], status: item.status, targets });
    }
  }
  return index;
}
export function resolveVerbAgreement(index, surface, region, { fantasyEnabled = true } = {}) {
  const analyses = (index.get(surface) ?? []).filter(
    (row) => row.regions.includes(region) && (fantasyEnabled || row.status !== 'genre-specific')
  );
  if (!analyses.length || analyses.some((row) => !row.targets.length)) return undefined;
  const targets = new Set(analyses.flatMap((row) => row.targets));
  if (targets.size !== 1) return undefined;
  const target = [...targets][0];
  return target === surface ? undefined : { surface: target, regions: [region] };
}
