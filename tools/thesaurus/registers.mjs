// Builder-only: maps OpenThesaurus parenthetical labels to register bits (see REGISTER_LABELS in
// candidate/language-engine/thesaurus.mjs). Only labels listed here become register marks. Every other parenthetical
// (valency markers such as "(sich)", "(etwas)", "(jemandem)", "(Hauptform)", "(variabel)", domain names such as "Kleidung",
// or the bare "..." of the export) is dropped from the term and is NOT used for filtering. Documented limit.
// Keys are lower-case, without the trailing period.
export const LABEL_TO_REGISTER = new Map([
  // fig: figurative use
  ['fig', 'fig'], ['auch figurativ', 'fig'], ['figurativ', 'fig'], ['bildlich', 'fig'], ['übertragen', 'fig'], ['auch fig', 'fig'],
  // geh: elevated / formal / euphemistic
  ['geh', 'geh'], ['gehoben', 'geh'], ['bildungssprachlich', 'geh'], ['literarisch', 'geh'], ['dichterisch', 'geh'],
  ['poetisch', 'geh'], ['poet', 'geh'], ['distanzsprachlich', 'geh'], ['euphemistisch', 'geh'], ['verhüllend', 'geh'],
  ['formell', 'geh'], ['förmlich', 'geh'], ['offiziell', 'geh'], ['amtlich', 'geh'], ['amtsdeutsch', 'geh'],
  ['verwaltungssprache', 'geh'], ['papierdeutsch', 'geh'], ['floskelhaft', 'geh'],
  // ugs: colloquial, jocular, ironic, sayings
  ['ugs', 'ugs'], ['umgangssprachlich', 'ugs'], ['salopp', 'ugs'], ['scherzhaft', 'ugs'], ['scherzhaft-ironisch', 'ugs'],
  ['jugendsprache', 'ugs'], ['jugendsprachlich', 'ugs'], ['kindersprache', 'ugs'], ['babysprache', 'ugs'],
  ['volksmundlich', 'ugs'], ['volkstümlich', 'ugs'], ['ironisch', 'ugs'], ['ironisierend', 'ugs'], ['auch ironisch', 'ugs'],
  ['spöttisch', 'ugs'], ['sarkastisch', 'ugs'], ['zynisch', 'ugs'], ['übertreibend', 'ugs'], ['verniedlichend', 'ugs'],
  ['kommentierend', 'ugs'], ['spruch', 'ugs'], ['redensart', 'ugs'], ['sprichwort', 'ugs'], ['modewort', 'ugs'],
  ['schlagwort', 'ugs'], ['gemeinplatz', 'ugs'], ['denglisch', 'ugs'], ['anglizismus', 'ugs'], ['neologismus', 'ugs'],
  ['werbesprachlich', 'ugs'], ['mediensprachlich', 'ugs'],
  // abw: derogatory
  ['abwertend', 'abw'], ['stark abwertend', 'abw'], ['negativ', 'abw'], ['beleidigend', 'abw'], ['aggressiv', 'abw'],
  ['pejorativ', 'abw'], ['abschätzig', 'abw'], ['herabsetzend', 'abw'],
  // selten: rare
  ['selten', 'selten'], ['sehr selten', 'selten'],
  // derb: vulgar
  ['derb', 'derb'], ['vulg', 'derb'], ['vulgär', 'derb'], ['obszön', 'derb'],
  // veraltet: archaic
  ['veraltet', 'veraltet'], ['veraltend', 'veraltet'], ['altertümelnd', 'veraltet'], ['altertümlich', 'veraltet'],
  ['historisch', 'veraltet'], ['alte schreibung bis 2017', 'veraltet'], ['mittelhochdeutsch', 'veraltet'],
  ['mittelniederdeutsch', 'veraltet'],
  // fach: technical and specialist
  ['fachspr', 'fach'], ['fachsprache', 'fach'], ['jargon', 'fach'], ['ns-jargon', 'fach'], ['juristisch', 'fach'],
  ['medizinisch', 'fach'], ['militärisch', 'fach'], ['botanisch', 'fach'], ['chemisch', 'fach'], ['biologisch', 'fach'],
  ['zoologisch', 'fach'], ['technisch', 'fach'], ['bergbau', 'fach'], ['seemännisch', 'fach'], ['jägersprache', 'fach'],
  ['sportsprache', 'fach'], ['linguistisch', 'fach'], ['wissenschaftlich', 'fach'], ['it-technik', 'fach'],
  ['kaufmännisch', 'fach'], ['finanziell', 'fach'], ['ökonomisch', 'fach'], ['religiös', 'fach'], ['biblisch', 'fach'],
  ['christlich', 'fach'], ['musik', 'fach'], ['theater', 'fach'], ['psychologisch', 'fach'], ['physikalisch', 'fach'],
  // regional: Austrian, Swiss, German regions, dialects
  ['österr', 'regional'], ['schweiz', 'regional'], ['regional', 'regional'], ['süddt', 'regional'], ['norddeutsch', 'regional'],
  ['ostdeutsch', 'regional'], ['westdeutsch', 'regional'], ['bundesdeutsch', 'regional'], ['bayr', 'regional'],
  ['bairisch', 'regional'], ['berlinerisch', 'regional'], ['rheinisch', 'regional'], ['kölsch', 'regional'],
  ['schwäbisch', 'regional'], ['sächsisch', 'regional'], ['wienerisch', 'regional'], ['hessisch', 'regional'],
  ['plattdeutsch', 'regional'], ['niederdeutsch', 'regional'], ['fränk', 'regional'], ['alemannisch', 'regional'],
  ['ruhrdt', 'regional'], ['pfälzisch', 'regional'], ['westfälisch', 'regional'], ['badisch', 'regional'],
  ['südtirolerisch', 'regional'], ['landschaftlich', 'regional'],
  // fremd: foreign-origin marks
  ['lat', 'fremd'], ['latein', 'fremd'], ['engl', 'fremd'], ['franz', 'fremd'], ['griechisch', 'fremd'], ['griech', 'fremd'],
  ['ital', 'fremd'], ['span', 'fremd'], ['portugiesisch', 'fremd'], ['japanisch', 'fremd'], ['chinesisch', 'fremd'],
  ['arabisch', 'fremd'], ['niederländisch', 'fremd'], ['niederl', 'fremd'], ['jidd', 'fremd'], ['hebr', 'fremd'],
  ['russ', 'fremd'], ['türk', 'fremd'],
  // abk: abbreviations and symbols (always excluded from suggestions)
  ['abkürzung', 'abk'], ['kurzform', 'abk'], ['einheitenzeichen', 'abk'], ['elementsymbol', 'abk'],
]);

/** Register name of one parenthetical label, or null when the label is not a register mark. */
export function registerOfLabel(label) {
  if (typeof label !== 'string') return null;
  const key = label.normalize('NFC').trim().toLowerCase().replace(/\.+$/u, '').replace(/\s+/gu, ' ');
  return LABEL_TO_REGISTER.get(key) ?? null;
}
