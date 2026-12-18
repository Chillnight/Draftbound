// Hint texts M3-7 (rule DB-ANALYSIS-0004), German and English. Data only: no UI and no rendering here.
// The view fills the {placeholders} from the finding params (sentenceCount, count, sceneCount, sceneTotal, forms).
// Keys: the rationale key of the findings (person-switch.first-in-third), plus the title of the hint group. Only the first
// person in a section in the third person is flagged; the other direction is a stated limit of the rule.
export const PERSON_SWITCH_TEXTS = Object.freeze({
  de: Object.freeze({
    'person-switch.title': 'Wechsel der Erzählperson',
    'person-switch.first-in-third':
      'Dieser Abschnitt ist sonst in der dritten Person erzählt ({sceneCount} von {sceneTotal} Sätzen nennen eine Person mit er, sie oder ihr Eigentum), hier steht ein Textstück in der ersten Person ({sentenceCount} Satz oder Sätze, etwa: {forms}). Ist der Wechsel gewollt, etwa als Einschub des Erzählers, kannst du ihn für diese Stelle bestätigen oder solche Wechsel für die gesamte Szene erlauben. Eine Szenenausnahme gilt auch für spätere Änderungen.',
  }),
  en: Object.freeze({
    'person-switch.title': 'Change of narrator person',
    'person-switch.first-in-third':
      'This section is otherwise narrated in the third person ({sceneCount} of {sceneTotal} sentences name a person with he, she or a possessive); here a passage in the first person follows ({sentenceCount} sentence(s), for example: {forms}). If the change is intended, for instance as an aside of the narrator, you can mark it as intentional here or allow these switches throughout the scene. A scene exception also applies to future edits.',
  }),
});
