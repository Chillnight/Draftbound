// Hinweistexte A-1 (rule DB-ANALYSIS-0001), German and English. Data only: no UI and no rendering here.
// The view fills the {placeholders} from the finding params (duCount, duForms, sieCount, sieForms).
// Keys: the rationale keys of the findings, plus the heading of the hint group.
export const ADDRESS_SWITCH_TEXTS = Object.freeze({
  de: Object.freeze({
    'address-switch.title': 'Anredewechsel du/Sie',
    'address-switch.mixed-address':
      'In diesem Redebeitrag stehen „du“-Formen ({duCount}: {duForms}) und „Sie“-Formen ({sieCount}: {sieForms}) nebeneinander. Ist der Wechsel gewollt, etwa für Distanz oder Ironie, kannst du den Hinweis übergehen; sonst passt du die Anrede in diesem Beitrag an.',
  }),
  en: Object.freeze({
    'address-switch.title': 'Form of address: du/Sie',
    'address-switch.mixed-address':
      'This speech uses informal “du” forms ({duCount}: {duForms}) and formal “Sie” forms ({sieCount}: {sieForms}) side by side. If the change is intended, for example for distance or irony, you can ignore this hint; otherwise, make the form of address in this speech consistent.',
  }),
});
