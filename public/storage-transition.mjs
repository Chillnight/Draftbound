export function storageTransition(plan, language = 'de') {
  const source = Number.isSafeInteger(plan.sourceSchema) ? plan.sourceSchema : '?';
  const target = Number.isSafeInteger(plan.targetSchema) ? plan.targetSchema : '?';
  if (plan.targetStorage !== 'full-v2') return source + ' → ' + target;
  const before = plan.sourceStorage === 'modular-v1' ? 'Modular V1'
    : plan.sourceStorage === 'full-v2' ? 'Modular V2'
      : language === 'en' ? 'Single file' : 'Einzeldatei';
  if (source === target) return source + ' · ' + before + ' → Modular V2';
  return source + ' (' + before + ') → ' + target + ' (Modular V2)';
}
