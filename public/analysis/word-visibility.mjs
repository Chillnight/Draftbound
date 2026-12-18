const MODES = Object.freeze(['narrow', 'all', 'broad']);
export const validWordVisibility = (mode) => MODES.includes(mode);
export const germanManuscript = (language) => /^de(?:[-_]|$)/i.test(language ?? 'de');
export function initialWordVisibility(preference, language) {
  if (preference === 'narrow' && !germanManuscript(language)) return 'all';
  return validWordVisibility(preference) ? preference : germanManuscript(language) ? 'narrow' : 'all';
}
export const visibilityFilters = (mode) => ({ excludeArticleConjunctions: mode === 'narrow', excludeFunctionWords: mode === 'broad' });
export const visibilityOf = (filters) => filters.excludeArticleConjunctions ? 'narrow' : filters.excludeFunctionWords ? 'broad' : 'all';
