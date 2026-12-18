/** Adds the project-scoped spelling master to general Options, or explains why it is unavailable. */
export function mountProjectSpellingControl({
  document: doc,
  form,
  project,
  enabled,
  onChange,
  labels,
}) {
  const label = doc.createElement('label');
  label.className = 'check-label project-spelling-option';
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.checked = project ? enabled : false;
  input.disabled = !project;
  label.append(input, doc.createTextNode(labels.label));

  const hint = doc.createElement('p');
  hint.className = 'helper project-spelling-hint';
  hint.textContent = project ? labels.projectHint : labels.noProjectHint;
  form.append(label, hint);

  input.addEventListener('change', () => {
    if (project) onChange?.(input.checked);
  });
  return { input, label, hint };
}

/** Applies a staged choice only when the project opened with Options still owns the current view. */
export function commitProjectSpellingDraft(owner, currentOwner, enabled, onCommit) {
  if (!owner || owner !== currentOwner || typeof enabled !== 'boolean') return false;
  return onCommit(owner, enabled) === true;
}
