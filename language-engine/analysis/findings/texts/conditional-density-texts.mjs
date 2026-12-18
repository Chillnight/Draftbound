// Hinweistexte A-3 (rule DB-ANALYSIS-0003), German and English. Data only: no UI and no rendering here.
// The view fills the {placeholders} from the finding params (count, sentences, forms).
// Keys: the rationale key of the findings, plus the title of the hint group.
export const CONDITIONAL_DENSITY_TEXTS = Object.freeze({
  de: Object.freeze({
    'conditional-density.title': 'Häufung von „würde“',
    'conditional-density.dense-paragraph':
      'In diesem Absatz stehen {count} Umschreibungen mit „würde“ ({forms}) in {sentences} Erzählsätzen. Ist die Häufung gewollt, kannst du den Hinweis übergehen; sonst prüfe, ob eine einfache Verbform den Absatz straffer macht.',
  }),
  en: Object.freeze({
    'conditional-density.title': 'Repeated “würde” constructions',
    'conditional-density.dense-paragraph':
      'This paragraph has {count} “würde” constructions ({forms}) in {sentences} narrative sentences. If the repetition is intended, you can ignore this hint; otherwise check whether a simple verb form tightens the paragraph.',
  }),
});
