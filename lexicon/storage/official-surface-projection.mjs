const LETTER_MARK_OR_NUMBER = /^[\p{L}\p{M}\p{N}]$/u;
const LETTER = /\p{L}/u;
const DISALLOWED_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const ALLOWED_SPACES = new Set([' ', '\u00a0', '\u2009', '\u202f']);
const HYPHENS = new Set(['-']);
const APOSTROPHES = new Set(["'", '\u2019']);
const SOURCE_ROLES = new Set([
  'headword', 'comma-listed-form', 'associated-lead-form', 'held-continuation', 'listed-comma-form'
]);

function unsupportedReason(surface, needsReview) {
  if (surface.length > 100) return 'surface-exceeds-100-characters';
  if (DISALLOWED_CONTROL.test(surface) || surface.includes('\u1d17')) return 'control-format-or-prefix-marker';
  if (surface !== surface.normalize('NFC')) return 'surface-is-not-exact-nfc';
  if (/[\[\]{}]/u.test(surface)) return 'editorial-bracket-notation';
  if (!surface) return 'empty-source-surface';

  const chars = [...surface];
  let hasLetter = false;
  let hasNumber = false;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (LETTER_MARK_OR_NUMBER.test(char)) {
      if (/\p{L}/u.test(char)) hasLetter = true;
      if (/\p{N}/u.test(char)) hasNumber = true;
      continue;
    }
    if (ALLOWED_SPACES.has(char)) {
      const previous = chars[index - 1];
      const next = chars[index + 1];
      const beginsElision = APOSTROPHES.has(next) && LETTER_MARK_OR_NUMBER.test(chars[index + 2] ?? '') && LETTER_MARK_OR_NUMBER.test(previous ?? '');
      if (!previous || !next || ALLOWED_SPACES.has(previous) || (!LETTER_MARK_OR_NUMBER.test(next) && !beginsElision)) return 'unsupported-spacing-or-punctuation';
      continue;
    }
    if (HYPHENS.has(char)) {
      const previous = chars[index - 1];
      const next = chars[index + 1];
      if (!previous || !next || !LETTER_MARK_OR_NUMBER.test(previous) || !LETTER_MARK_OR_NUMBER.test(next)) return 'unsupported-spacing-or-punctuation';
      continue;
    }
    if (APOSTROPHES.has(char)) {
      const previous = chars[index - 1];
      const next = chars[index + 1];
      const previousBeforeSpace = ALLOWED_SPACES.has(previous) && LETTER_MARK_OR_NUMBER.test(chars[index - 2] ?? '');
      const nextAfterSpace = ALLOWED_SPACES.has(next) && LETTER_MARK_OR_NUMBER.test(chars[index + 2] ?? '');
      const leadingElision = (index === 0 || previousBeforeSpace) && !!next && LETTER_MARK_OR_NUMBER.test(next);
      const trailingElision = !!previous && LETTER_MARK_OR_NUMBER.test(previous) && (index === chars.length - 1 || nextAfterSpace);
      const internalApostrophe = !!previous && !!next && LETTER_MARK_OR_NUMBER.test(previous) && LETTER_MARK_OR_NUMBER.test(next);
      if (!leadingElision && !trailingElision && !internalApostrophe) return 'unsupported-spacing-or-punctuation';
      continue;
    }
    if (char === '.') {
      const previous = chars[index - 1];
      const next = chars[index + 1];
      if (!previous || !LETTER_MARK_OR_NUMBER.test(previous) || (next && !LETTER_MARK_OR_NUMBER.test(next) && !ALLOWED_SPACES.has(next))) return 'unsupported-spacing-or-punctuation';
      continue;
    }
    return 'unsupported-punctuation-or-character';
  }
  if (!hasLetter && !(hasNumber && needsReview)) return 'numeric-or-symbol-only-requires-review';
  return null;
}

function sourceLocationsFor(entry, surface, sourceRole) {
  const locations = [];
  if (sourceRole === 'headword' && entry.headword === surface) locations.push(...(entry.sourceLocations ?? []));
  for (const location of entry.variantLocations ?? []) if (location.surface === surface) locations.push(location);
  for (const lead of entry.additionalLeadHeadwords ?? []) if (lead.surface === surface && lead.sourceLocation) locations.push(lead.sourceLocation);
  return locations;
}

function validateCanonicalEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.id !== 'string' || !entry.id ||
      !Array.isArray(entry.pdfPages) || !entry.pdfPages.length || entry.pdfPages.some(page => !Number.isInteger(page) || page < 1) ||
      !['headword', 'prefix', 'phrase', 'cross-reference', 'uncertain'].includes(entry.kind) ||
      typeof entry.needsReview !== 'boolean' || entry.headword === null || typeof entry.headword !== 'string') {
    throw new TypeError('Malformed canonical official wordlist entry');
  }
  if (!Array.isArray(entry.surfaceKeys) || entry.surfaceKeys.length > 1000) throw new TypeError(`Canonical entry ${entry.id} lacks bounded exact source surfaceKeys`);
}

export function projectOfficialSurfaceEntry(entry) {
  validateCanonicalEntry(entry);
  const surfaces = [];
  const reviews = [];
  entry.surfaceKeys.forEach((key, keyIndex) => {
    if (!key || typeof key !== 'object' || Array.isArray(key) || typeof key.surface !== 'string' ||
        typeof key.role !== 'string' || typeof key.eligibleForOrthographyConfirmation !== 'boolean') {
      throw new TypeError(`Malformed exact source surface key in ${entry.id} at index ${keyIndex}`);
    }
    const roleKnown = SOURCE_ROLES.has(key.role);
    const role = key.role === 'headword' ? 'headword' : 'variant';
    const reason = !roleKnown ? 'unknown-source-role' : unsupportedReason(key.surface, entry.needsReview);
    const sourceScope = {pdfPages: entry.pdfPages, sourceLocations: sourceLocationsFor(entry, key.surface, key.role)};
    if (reason) {
      reviews.push({entryId: entry.id, keyIndex, rawSurface: key.surface, sourceRole: key.role, reason, sourceKey: key, sourceScope});
      return;
    }
    const numericOnly = !LETTER.test(key.surface);
    // SOURCE_LISTED means this exact surface key occurs in the source; it never verifies POS, morphology, meaning, or runtime eligibility.
    const state = !numericOnly && key.eligibleForOrthographyConfirmation && !entry.needsReview &&
      ['headword', 'phrase', 'cross-reference'].includes(entry.kind) ? 'SOURCE_LISTED' : 'NEEDS_REVIEW';
    surfaces.push({entryId: entry.id, surfaceNfc: key.surface, role, state});
  });
  const unique = new Map();
  for (const surface of surfaces) {
    const key = `${surface.entryId}\u0000${surface.surfaceNfc}\u0000${surface.role}`;
    const previous = unique.get(key);
    if (!previous) unique.set(key, surface);
    else if (previous.state !== surface.state) previous.state = 'NEEDS_REVIEW';
  }
  return {surfaces: [...unique.values()], reviews};
}

export function rebuildOfficialSurfaceProjection(db) {
  const entries = db.prepare(`SELECT entry_id AS entryId, headword, entry_kind AS kind,
    pdf_pages_json AS pdfPages, needs_review AS needsReview, entry_json AS entryJson
    FROM official_wordlist_entries ORDER BY entry_id`).all();
  db.exec('DELETE FROM official_entry_surfaces; DELETE FROM official_surface_projection_reviews;');
  const addSurface = db.prepare('INSERT INTO official_entry_surfaces(entry_id,surface_nfc,surface_role,reference_state) VALUES(?,?,?,?)');
  const addReview = db.prepare(`INSERT INTO official_surface_projection_reviews
    (entry_id,key_index,raw_surface,source_role,reason,source_key_json,source_scope_json) VALUES(?,?,?,?,?,?,?)`);
  let surfaceCount = 0;
  let reviewCount = 0;
  for (const row of entries) {
    const entry = JSON.parse(row.entryJson);
    if (entry.id !== row.entryId || entry.headword !== row.headword || entry.kind !== row.kind ||
        JSON.stringify(entry.pdfPages) !== row.pdfPages || Number(entry.needsReview) !== row.needsReview) {
      throw new Error(`Canonical official entry projection is malformed: ${row.entryId}`);
    }
    const projected = projectOfficialSurfaceEntry(entry);
    for (const surface of projected.surfaces) {
      addSurface.run(surface.entryId, surface.surfaceNfc, surface.role, surface.state);
      surfaceCount += 1;
    }
    for (const review of projected.reviews) {
      addReview.run(review.entryId, review.keyIndex, review.rawSurface, review.sourceRole, review.reason, JSON.stringify(review.sourceKey), JSON.stringify(review.sourceScope));
      reviewCount += 1;
    }
  }
  return {entries: entries.length, surfaces: surfaceCount, unindexed: reviewCount};
}
