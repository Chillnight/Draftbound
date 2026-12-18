export const CORKBOARD_LOCAL_ROLES = {
  thought: ['Notiz', 'Note'],
  question: ['Frage', 'Question'],
  heading: ['Text', 'Text'],
};

export const CORKBOARD_REFERENCE_KINDS = {
  scene: ['Szene', 'Scene'], chapter: ['Kapitel', 'Chapter'], world: ['Weltbau', 'Worldbuilding'],
  note: ['Projektnotiz', 'Project note'], timeline: ['Zeitleiste', 'Timeline'], research: ['Recherche', 'Research'],
};

export function corkboardReferenceKey({ owner, kind, id, seriesId }) {
  return JSON.stringify([owner, seriesId ?? null, kind, id]);
}

export function corkboardSourceTitleLabels(source) {
  if (source?.title) return [source.title, source.title];
  if (source?.ref.kind === 'scene') return ['Unbenannte Szene', 'Untitled scene'];
  return ['Quelle nicht verfügbar', 'Source unavailable'];
}

export function corkboardNodeKindLabels(node) {
  return node.kind === 'local' ? CORKBOARD_LOCAL_ROLES[node.role] :
    CORKBOARD_REFERENCE_KINDS[node.ref.kind] ?? ['Beziehung', 'Relationship'];
}

export function normalizeCorkboardFilter(text) {
  return text.trim().toLowerCase();
}

export function matchesCorkboardFilter(node, source, query) {
  if (!query) return true;
  const local = node.kind === 'local';
  const titles = local ? [node.title, node.title] : corkboardSourceTitleLabels(source);
  const kinds = corkboardNodeKindLabels(node);
  // Both interfaces accept the displayed labels in either supported UI language.
  return kinds.some((kind, index) => [titles[index], kind, node.body, node.caption, source?.subtitle, source?.category, source?.search]
    .join(' ').toLowerCase().includes(query));
}

export function listCorkboardSources(project, bible) {
  if (!project) return [];
  const sources = [];
  const add = (kind, value, fields = {}, seriesId = null) => {
    const ref = { owner: seriesId ? 'series' : 'book', kind, id: value.id };
    if (seriesId) ref.seriesId = seriesId;
    sources.push({ ref, title: value.title, ...fields });
  };
  for (const chapter of project.chapters) {
    add('chapter', chapter);
    for (const scene of chapter.scenes) add('scene', scene, {
      subtitle: chapter.title,
      search: [scene.synopsis, scene.pov, scene.place, scene.tags, scene.storyline, scene.status].join(' '),
    });
  }
  for (const world of project.world ?? []) add('world', world, { category: world.category });
  for (const note of project.notes ?? []) add('note', note);
  for (const event of project.timeline ?? []) add('timeline', event, { subtitle: event.date });
  for (const entry of project.research ?? []) add('research', entry);
  if (bible?.id && bible.id === project.series?.id) {
    for (const world of bible.world ?? []) add('world', world, { category: world.category }, bible.id);
  }
  return sources;
}
