// Texts of the analysis panel, German and English. Each entry is a key with its German and English text. Nothing is
// registered with the app's translation table (B1): the panel selects its texts by the language it is given. Placeholders
// are written as `{name}`. The view models pass the language explicitly and never read the DOM.

import { COMPARISON_ENTRIES } from './analysis-i18n-comparison.mjs';
import { ALTERNATIVES_ENTRIES } from './analysis-i18n-alternatives.mjs';
import { GESTURE_ENTRIES } from './analysis-i18n-gesture.mjs';
import { READINGS_ENTRIES } from './analysis-i18n-readings.mjs';
import { STYLE_ENTRIES } from './analysis-i18n-style.mjs';
import { COMPASS_ENTRIES } from './analysis-i18n-compass.mjs';
import { MARKS_ENTRIES } from './analysis-i18n-marks.mjs';
import { SPEAKERS_ENTRIES } from './analysis-i18n-speakers.mjs';
import { VOICES_ENTRIES } from './analysis-i18n-voices.mjs';
import { PERSON_RULE_ENTRIES } from './analysis-i18n-person.mjs';

/** @type {Readonly<Record<string, readonly [string, string]>>} */
const ENTRIES = Object.freeze({
  ...COMPARISON_ENTRIES,
  ...READINGS_ENTRIES,
  ...STYLE_ENTRIES,
  ...COMPASS_ENTRIES,
  ...MARKS_ENTRIES,
  ...GESTURE_ENTRIES,
  ...ALTERNATIVES_ENTRIES,
  ...SPEAKERS_ENTRIES,
  ...VOICES_ENTRIES,
  ...PERSON_RULE_ENTRIES,
  'panel.title': ['Autorenanalyse', 'Author analysis'],
  'panel.switch': ['Autorenanalyse einschalten', 'Turn on author analysis'],
  'panel.switchHint': [
    'Ausgeschaltet entstehen kein Index und kein Hintergrundauftrag.',
    'When off, no index is built and no background job runs.',
  ],
  'panel.off': [
    'Die Autorenanalyse ist für dieses Projekt ausgeschaltet. Es wird nichts berechnet.',
    'Author analysis is off for this project. Nothing is computed.',
  ],
  'panel.close': ['Schließen', 'Close'],
  'panel.dual': ['Dualansicht', 'Dual view'],
  'panel.backToWindow': ['Als Fenster anzeigen', 'Show as a window'],
  'panel.hidePlaces': ['Fundstellen ausblenden', 'Hide places'],
  'panel.resize': ['Größe der Autorenanalyse ändern', 'Resize author analysis'],
  'panel.resizeHint': ['Ziehen oder mit den Pfeiltasten die Größe ändern.', 'Drag or use the arrow keys to resize.'],
  'panel.moveHint': ['Zum Verschieben ziehen oder die Pfeiltasten benutzen.', 'Drag or use the arrow keys to move.'],
  'panel.sections': ['Bereiche der Autorenanalyse', 'Sections of author analysis'],
  'section.overview': ['Übersicht', 'Overview'],
  'section.words': ['Wörter', 'Words'],
  'section.ngrams': ['Wortgruppen', 'Word groups'],
  'section.occurrences': ['Fundstellen', 'Places'],
  'section.repetition': ['Wiederholungen', 'Repetitions'],
  'section.findings': ['Hinweise', 'Hints'],
  'rep.heading': ['Wiederholungen im Umfang', 'Repetitions in this scope'],
  'rep.off': [
    'Wiederholungen sind ausgeschaltet. Es wird nichts berechnet.',
    'Repetitions are switched off. Nothing is calculated.',
  ],
  'rep.loading': ['Wird berechnet …', 'Calculating …'],
  'rep.empty': ['Keine Wiederholungen in diesem Umfang.', 'No repetitions in this scope.'],
  'rep.onePlace': ['1 Stelle', '1 place'],
  'rep.oneScene': ['1 Szene', '1 scene'],
  'rep.count': ['{count} Stellen', '{count} places'],
  'rep.scenes': ['{count} Szenen', '{count} scenes'],
  'rep.density': ['Dichte {value}', 'density {value}'],
  'rep.window': ['Fenster {words} Wörter', 'window {words} words'],
  'rep.excepted': ['Ausnahme', 'Exception'],
  'rep.kind.immediate': ['unmittelbar', 'immediate'],
  'rep.kind.window': ['Nahfenster', 'nearby window'],
  'rep.kind.sentenceStart': ['gleicher Satzanfang', 'same sentence start'],
  'rep.kind.phrase': ['Wortgruppe', 'word group'],
  'rep.kind.dialogTag': ['Redebegleitung', 'dialogue tag'],
  'rep.kind.favorite': ['Lieblingswort', 'favourite word'],
  'rep.once': ['Diese Stelle ignorieren, bis sich die Szene ändert', 'Ignore this place until the scene changes'],
  'rep.here': ['Hier zulassen', 'Allow here'],
  'rep.scene': ['In dieser Szene zulassen', 'Allow in this scene'],
  'rep.project': ['Im Projekt zulassen', 'Allow in the project'],
  'rep.word': ['Wort zulassen', 'Allow word'],
  'rep.leitmotiv': ['Als Leitmotiv zulassen', 'Allow as leitmotif'],
  'rep.reason': ['Grund (Pflicht beim Leitmotiv)', 'Reason (required for a leitmotif)'],
  'rep.reasonRequired': ['Für ein Leitmotiv ist ein Grund nötig.', 'A leitmotif needs a reason.'],
  'rep.noPlace': ['Zuerst eine Stelle auswählen.', 'Select a place first.'],
  'rep.wordNotAllowed': [
    'Nur Einzelwörter lassen sich als Wort zulassen.',
    'Only single words can be allowed as a word.',
  ],
  'rep.decisions': ['Ausgeblendet: Cluster und Wörter ({count})', 'Hidden: clusters and words ({count})'],
  'rep.revoke': ['Widerrufen', 'Revoke'],
  'rep.jump': ['Zur Stelle', 'Go to place'],
  'rep.state.applied': ['wirksam', 'active'],
  'rep.state.stale': ['veraltet, Text geändert, nichts verschoben', 'outdated, text changed, nothing moved'],
  'rep.state.missing': ['Szene fehlt', 'scene missing'],
  'rep.state.revised': ['Szene geändert, Stelle wieder sichtbar', 'scene changed, place visible again'],
  'rep.state.needsReview': ['prüfbedürftig, Entscheidung bleibt erhalten und ist nicht wirksam', 'needs review, decision is kept and not applied'],
  'rep.state.pinned': ['angeheftet', 'pinned'],
  'rep.action.pin': ['angeheftet', 'pinned'],
  'dec.place': ['Stelle „{quote}“ in {scene}', 'place “{quote}” in {scene}'],
  'dec.scene': ['Szene {scene}', 'scene {scene}'],
  'dec.project': ['ganzes Projekt', 'whole project'],
  'dec.allScenes': ['alle Szenen', 'all scenes'],
  'dec.word': ['Wort', 'word'],
  'dec.unknownScene': ['Szene nicht gefunden', 'scene not found'],
  'list.more': ['Weitere {count} laden ({shown} von {total} gezeigt)', 'Load {count} more ({shown} of {total} shown)'],
  'list.end': ['Ende der Liste ({count} Einträge)', 'End of list ({count} entries)'],
  'error.decision': [
    'Die Entscheidung konnte nicht gespeichert werden ({field}).',
    'The decision could not be saved ({field}).',
  ],
  'error.project.changed': [
    'Das Projekt wurde gewechselt, bevor die Entscheidungen gespeichert waren. Sie wurden verworfen, das neue Projekt ist unverändert.',
    'The project was changed before the decisions were saved. They were discarded; the new project is unchanged.',
  ],
  'error.decision.limit': [
    'Es sind schon sehr viele Entscheidungen gespeichert. Bitte erst einige widerrufen.',
    'A great many decisions are stored already. Please revoke some first.',
  ],
  'find.phase.unavailable': ['Hinweise nicht verfügbar: {reason}', 'Hints unavailable: {reason}'],
  'find.phase.unsupported': [
    'Hinweise für diese Sprache nicht unterstützt',
    'Hints are not supported for this language',
  ],
  'find.phase.stale': [
    'Hinweise veraltet, werden neu abgefragt ({reason})',
    'Hints outdated, being asked again ({reason})',
  ],
  'find.phase.updating': ['Hinweise werden berechnet …', 'Calculating hints …'],
  'find.phase.partial': ['Hinweise unvollständig: {reason}', 'Hints incomplete: {reason}'],
  'find.rulesUnavailable': [
    '{count} Regel kann noch nicht lesen und liefert vorerst keine Hinweise.',
    '{count} rule cannot read yet and gives no hints for now.',
  ],
  'find.localOnly': [
    'Die eingeschaltete Regel wirkt im Bereich „Namen“; hier gibt es dazu keine Liste.',
    'The rule that is on works in the section “Names”; there is no list for it here.',
  ],
  'rep.action.ignoreOnce': ['einmal ignoriert', 'ignored once'],
  'rep.action.allowHere': ['hier zugelassen', 'allowed here'],
  'rep.action.allowScene': ['in Szene zugelassen', 'allowed in scene'],
  'rep.action.allowProject': ['im Projekt zugelassen', 'allowed in project'],
  'rep.action.allowWord': ['Wort zugelassen', 'word allowed'],
  'find.off': ['Hinweise sind ausgeschaltet. Es wird nichts geprüft.', 'Hints are switched off. Nothing is checked.'],
  'find.rulesOff': [
    'Alle Hinweisregeln sind aus. Eine Regel einschalten, um Hinweise zu sehen.',
    'All hint rules are off. Switch a rule on to see hints.',
  ],
  'find.none': ['Keine Hinweise für die eingeschalteten Regeln.', 'No hints for the rules that are on.'],
  'find.hidden': ['{count} ausgeblendet', '{count} hidden'],
  'find.rejected': ['{count} von der Prüfung verworfen', '{count} rejected by the check'],
  'find.explain': ['Erklärung', 'Explanation'],
  'find.limits': ['Grenzen', 'Limits'],
  'find.ruleFailed': [
    'Eine Hinweisregel ist ausgefallen ({count}). Ihre Hinweise fehlen hier; die übrigen Regeln liefern weiter.',
    'A hint rule failed ({count}). Its hints are missing here; the other rules still report.',
  ],
  'find.hiddenHeading': ['Ausgeblendete Hinweise ({count})', 'Hidden hints ({count})'],
  'find.hiddenNone': ['Keine ausgeblendeten Hinweise.', 'No hidden hints.'],
  'rule.DB-ANALYSIS-0001.title': ['Anredewechsel du/Sie', 'Form of address du/Sie'],
  'rule.DB-ANALYSIS-0001.explain': [
    'Zeigt einen Redebeitrag, in dem „du“-Formen und „Sie“-Formen nebeneinander stehen. Die Regel liest nur Rede mit eindeutiger Zuordnung.',
    'Shows a speech in which “du” and “Sie” forms stand side by side. The rule reads only speech with a clear attribution.',
  ],
  'rule.DB-ANALYSIS-0001.limits': [
    'Keine Aussage über Beiträge hinweg. Schweigt bei Satzanfang mit Sie oder Ihr, wiedergegebener Rede, Zitaten, Briefen, Schildern, wechselndem Angesprochenen, „ihr“ (2. Person Plural) und Versen.',
    'No statement across speeches. Silent for a sentence-initial Sie or Ihr, reported speech, quotations, letters, signs, a change of addressee, “ihr” (second person plural) and verse.',
  ],
  'rule.DB-ANALYSIS-0003.title': ['Häufung von „würde“', 'Repeated “würde” constructions'],
  'rule.DB-ANALYSIS-0003.explain': [
    'Zeigt einen Absatz im Erzähltext mit vielen würde-Umschreibungen.',
    'Shows a narrative paragraph with many würde constructions.',
  ],
  'rule.DB-ANALYSIS-0003.limits': [
    'Zählt nur im Erzähltext. Gegenfälle: indirekte Rede, Futur in der Vergangenheit, Höflichkeitsformen. Die Regel bewertet nicht, sie zeigt nur die Dichte.',
    'Counts only in narration. Counter-cases: indirect speech, future in the past, polite forms. The rule does not judge; it only shows the density.',
  ],
  'rule.DB-NAME-0001.title': ['Uneinheitlich geschriebene Namen', 'Names written inconsistently'],
  'rule.DB-NAME-0001.explain': [
    'Schaltet den Bereich „Namen“ ein: Namen, die im Projekt unterschiedlich geschrieben sind, mit einem Vorschlag und den Fundstellen.',
    'Switches on the section “Names”: names that are written differently in the project, with a suggestion and the places.',
  ],
  'rule.DB-NAME-0001.limits': [
    'Wirkt nur im Bereich „Namen“ und ändert nie Text. Die Namensprüfung im Editor bleibt, wie sie ist; der Bereich zeigt sie in der Ansicht.',
    'Works only in the section “Names” and never changes text. The name check in the editor stays as it is; the section shows it in the view.',
  ],
  'section.names': ['Namen', 'Names'],
  'names.intro': [
    'Namen, die im Projekt unterschiedlich geschrieben sind. Die Namensprüfung schlägt eine Schreibung vor; geändert wird nichts ohne Ihre Entscheidung.',
    'Names that are written differently in the project. The name check suggests one spelling; nothing changes without your decision.',
  ],
  'names.empty': ['Keine uneinheitlich geschriebenen Namen gefunden.', 'No names written inconsistently were found.'],
  'names.checking': ['Die Namen werden geprüft.', 'The names are being checked.'],
  'names.partial': [
    'Einige Szenen konnten nicht geprüft werden. Die Liste ist unvollständig.',
    'Some scenes could not be checked. The list is incomplete.',
  ],
  'names.truncated': [
    'Es werden nur die ersten Hinweise gezeigt ({count} Stellen).',
    'Only the first hints are shown ({count} places).',
  ],
  'names.proposal': ['Vorschlag: „{canonical}“', 'Suggestion: “{canonical}”'],
  'names.unresolved': ['Uneinheitlich, ohne Vorschlag', 'Inconsistent, without a suggestion'],
  'names.count': ['{count} Fundstellen', '{count} places'],
  'names.variant': ['{count}×', '{count}×'],
  'names.replace': ['→ „{replacement}“', '→ “{replacement}”'],
  'status.label': ['Stand', 'Status'],
  'status.current': ['aktuell', 'up to date'],
  'status.updating': ['wird aktualisiert', 'updating'],
  'status.updatingProgress': ['wird aktualisiert, {done} von {total} Szenen', 'updating, {done} of {total} scenes'],
  'status.stale': ['veraltet (Revision {revision})', 'outdated (revision {revision})'],
  'status.partial': ['unvollständig ({count} Szenen)', 'incomplete ({count} scenes)'],
  'status.partialUnknown': ['unvollständig', 'incomplete'],
  'status.unavailable': ['nicht verfügbar: {reason}', 'unavailable: {reason}'],
  'status.disabled': ['ausgeschaltet', 'off'],
  'status.closed': ['nicht geöffnet', 'not open'],
  'scene.untitled': ['Szene {n}', 'Scene {n}'],
  'status.serviceStale': ['veraltet, Übertragung unterbrochen: {reason}', 'outdated, transfer interrupted: {reason}'],
  'status.retry': ['Wiederholen', 'Retry'],
  'status.empty': ['keine Szenen im Umfang', 'no scenes in scope'],
  'empty.scope': [
    'Im gewählten Umfang gibt es keine Szenen. Bei „nur Manuskript“ können alle Szenen ausgeschlossen sein.',
    'The chosen scope contains no scenes. With “manuscript only”, all scenes may be excluded.',
  ],
  'status.unsupported': ['in dieser Sprache nicht verfügbar', 'not available in this language'],
  'status.scope': ['Umfang: {scope}', 'Scope: {scope}'],
  'status.filters': ['Filter: {filters}', 'Filters: {filters}'],
  'status.noFilters': ['ohne Filter', 'no filters'],
  'reason.worker-lost': ['Hintergrunddienst verloren', 'background service lost'],
  'reason.closed': ['geschlossen', 'closed'],
  'reason.invalid': ['ungültige Anfrage', 'invalid request'],
  'reason.open-refused': ['Sitzung abgelehnt', 'session refused'],
  'reason.sync-failed': ['Szenen konnten nicht übertragen werden', 'scenes could not be sent'],
  'reason.budget-limited': ['Grenze erreicht', 'limit reached'],
  'reason.empty-scope': ['keine Szenen im Umfang', 'no scenes in scope'],
  'reason.busy': ['Dienst ausgelastet', 'service busy'],
  'reason.refused': ['Anfrage vom Dienst abgelehnt', 'request refused by the service'],
  'reason.lost': ['Verbindung zum Hintergrunddienst verloren', 'connection to the background service lost'],
  'reason.send-failed': ['Übertragung fehlgeschlagen', 'transfer failed'],
  'reason.superseded': ['durch eine neuere Anfrage ersetzt', 'replaced by a newer request'],
  'reason.older-version': ['neuere Fassung vorhanden', 'newer version present'],
  'reason.corrupt-index': ['Index beschädigt', 'index damaged'],
  'reason.language': ['Sprache nicht unterstützt', 'language not supported'],
  'reason.lemma-unavailable': ['Grundformen fehlen', 'base forms missing'],
  'reason.unknown': ['unbekannter Grund', 'unknown reason'],
  'value.none': ['–', '–'],
  'value.updating': ['wird berechnet', 'computing'],
  'value.stale': ['veraltet', 'outdated'],
  'value.partial': ['teilweise', 'partial'],
  'value.unsupported': ['nicht unterstützt', 'not supported'],
  'value.unavailable': ['nicht verfügbar', 'not available'],
  'value.budgetLimited': ['Grenze erreicht', 'limit reached'],
  'value.corrupt': ['Index beschädigt', 'index damaged'],
  'value.emptyScope': ['keine Szenen im Umfang', 'no scenes in scope'],
  'value.unclassified': ['{count} Wörter nicht klassifiziert', '{count} words not classified'],
  'overview.heading': ['Zahlen zum Umfang', 'Figures for this scope'],
  'overview.group.counts': ['Mengen', 'Counts'],
  'overview.group.sentences': ['Satzlängen', 'Sentence lengths'],
  'overview.group.speech': ['Rede', 'Dialogue'],
  'overview.chapters': ['Verteilung je Kapitel', 'Distribution by chapter'],
  'overview.chapterWords': ['{words} Wörter ({share} %)', '{words} words ({share} %)'],
  'overview.longest': ['Längster Satz: {words} Wörter', 'Longest sentence: {words} words'],
  'overview.progress': ['Schreibfortschritt', 'Writing progress'],
  'overview.progressToday': ['heute geschrieben: {words}', 'written today: {words}'],
  'overview.progressGoal': ['Ziel: {goal}', 'Goal: {goal}'],
  'words.filters': ['Filter', 'Filters'],
  'words.dialog': ['Rede/Erzähltext', 'Dialogue/narration'],
  'words.dialogAll': ['Rede und Erzähltext', 'Dialogue and narration'],
  'words.dialogSpeech': ['nur Rede', 'dialogue only'],
  'words.dialogNarration': ['nur Erzähltext', 'narration only'],
  'words.excludeFunctionWords': ['Funktionswörter ausschließen', 'Exclude function words'],
  'words.excludeProjectWords': ['Projektwörter ausschließen', 'Exclude project words'],
  'words.manuscriptOnly': ['nur Manuskript', 'manuscript only'],
  'words.minLength': ['Mindestlänge in Zeichen', 'Minimum length in characters'],
  'words.pos': ['Wortart', 'Part of speech'],
  'words.search': ['Wortform suchen', 'Search word forms'],
  'words.sort': ['Sortierung', 'Sort'],
  'words.sortCount': ['nach Häufigkeit', 'by frequency'],
  'words.sortKey': ['alphabetisch', 'alphabetically'],
  'words.pin': ['Pinnen', 'Pin'],
  'words.unpin': ['Pin lösen', 'Unpin'],
  'words.pinned': ['gepinnt', 'pinned'],
  'words.col.word': ['Wort', 'Word'],
  'words.col.count': ['Anzahl', 'Count'],
  'words.col.perThousand': ['je 1.000', 'per 1,000'],
  'words.col.share': ['Anteil', 'Share'],
  'words.col.scenes': ['Szenen', 'Scenes'],
  'words.col.peak': ['größte Dichte', 'densest part'],
  'words.window': ['Fenster für die Dichte', 'Window for density'],
  'words.peak': ['{count} in {window} Wörtern', '{count} in {window} words'],
  'words.peakMissing': ['keine Dichte', 'no density'],
  'words.loadMore': ['Mehr laden', 'Load more'],
  'words.loaded': ['{shown} von {total} angezeigt', '{shown} of {total} shown'],
  'words.empty': ['Keine Treffer im gewählten Umfang.', 'No matches in this scope.'],
  'words.scope': ['Bereich', 'Scope'],
  'words.n': ['Wortlänge', 'Words per group'],
  'words.minCount': ['Mindesthäufigkeit (mindestens 2)', 'Minimum count (at least 2)'],
  'words.nWords': ['{n} Wörter', '{n} words'],
  'words.nCount': ['{count} Mal', '{count} times'],
  'words.nOnlyEnglishNote': ['Wortgruppen gibt es nur für Deutsch.', 'Word groups are only available for German.'],
  'scope.project': ['Projekt', 'Project'],
  'scope.chapter': ['Kapitel', 'Chapter'],
  'scope.scene': ['Szene', 'Scene'],
  'occ.heading': ['Fundstellen: {label}', 'Places: {label}'],
  'occ.count': ['{shown} von {total} Stellen', '{shown} of {total} places'],
  'occ.truncated': [
    'Nur die ersten {reachable} Stellen sind abrufbar.',
    'Only the first {reachable} places can be listed.',
  ],
  'occ.prev': ['Vorherige Stelle', 'Previous place'],
  'occ.next': ['Nächste Stelle', 'Next place'],
  'occ.open': ['Fundstellen anzeigen', 'Show places'],
  'occ.jump': ['Zur Stelle im Text', 'Go to the place in the text'],
  'occ.empty': [
    'Wähle eine Zahl oder ein Wort, um die Fundstellen zu sehen.',
    'Choose a figure or word to see its places.',
  ],
  'occ.none': ['Keine Fundstellen im gewählten Umfang.', 'No places in this scope.'],
  'occ.state.current': ['Stelle stimmt', 'place matches'],
  'occ.state.stale': ['veraltet, Text wurde geändert; nichts verschoben', 'outdated, text was changed; nothing moved'],
  'occ.state.missing': ['Szene ist nicht mehr vorhanden', 'scene no longer exists'],
  'occ.state.unreachable': ['Stelle ist im Editor nicht sichtbar', 'place is not visible in the editor'],
  'occ.jumped': ['Stelle im Text markiert', 'place selected in the text'],
  'occ.gone': ['Stelle nicht mehr vorhanden', 'place no longer present'],
  'occ.label.sentence': ['Satz', 'Sentence'],
  'occ.label.word': ['Wort „{label}“', 'Word “{label}”'],
  'occ.label.ngram': ['Wortgruppe „{label}“', 'Word group “{label}”'],
  'occ.label.sentences.longest': ['längster Satz', 'longest sentence'],
  'occ.label.words.concentration': ['Dichte von „{label}“', 'Density of “{label}”'],
  'occ.label.cluster': ['Wiederholung „{label}“', 'Repetition “{label}”'],
  'metric.overview.words': ['Wörter', 'Words'],
  'metric.overview.characters': ['Zeichen mit Leerzeichen', 'Characters with spaces'],
  'metric.overview.charactersNoSpaces': ['Zeichen ohne Leerzeichen', 'Characters without spaces'],
  'metric.overview.sentences': ['Sätze', 'Sentences'],
  'metric.overview.paragraphs': ['Absätze', 'Paragraphs'],
  'metric.overview.scenes': ['Szenen', 'Scenes'],
  'metric.overview.chapters': ['Kapitel', 'Chapters'],
  'metric.sentences.lengthMedian': ['Median', 'Median'],
  'metric.sentences.lengthP90': ['90. Perzentil', '90th percentile'],
  'metric.sentences.lengthMean': ['Mittel', 'Mean'],
  'metric.sentences.lengthDeviation': ['Streuung', 'Spread'],
  'metric.sentences.longest': ['Längster Satz', 'Longest sentence'],
  'metric.speech.share': ['Anteil Rede · automatisch', 'Share of dialogue · automatic'],
  'metric.words.distinctForms': ['verschiedene Wortformen', 'distinct word forms'],
  'metric.words.distinctLemmas': ['verschiedene Grundformen', 'distinct base forms'],
  'metric.words.concentration': ['größte Dichte', 'densest part'],
  'def.words.distinctLemmas': [
    'Anzahl verschiedener Grundformen. Nur sichere Zuordnungen mit genau einer Lesart; ohne Sprachkern nicht verfügbar.',
    'Number of distinct base forms. Only secure assignments with exactly one reading; not available without the language core.',
  ],
  'def.overview.words': [
    'Wörter nach der Wortdefinition der Schreibstatistik. Nenner: alle Szenen des Umfangs. Ausnahmen: keine.',
    'Words by the word definition of the writing statistics. Denominator: all scenes in scope. Exclusions: none.',
  ],
  'def.overview.characters': [
    'Zeichen des Szenentextes einschließlich Leerzeichen. Absatzgrenzen zählen nicht.',
    'Characters of the scene text including spaces. Paragraph breaks do not count.',
  ],
  'def.overview.charactersNoSpaces': [
    'Zeichen des Szenentextes ohne Leerzeichen.',
    'Characters of the scene text without spaces.',
  ],
  'def.overview.sentences': [
    'Sätze nach der Satzregel der Analyse (versioniert). Nenner: alle Szenen des Umfangs.',
    'Sentences by the versioned sentence rule of the analysis. Denominator: all scenes in scope.',
  ],
  'def.overview.paragraphs': ['Absätze, getrennt durch eine Leerzeile.', 'Paragraphs, separated by a blank line.'],
  'def.overview.scenes': [
    'Szenen im Umfang. Ein Kapitel ohne Szenen zählt als eine Szene.',
    'Scenes in scope. A chapter without scenes counts as one scene.',
  ],
  'def.overview.chapters': [
    'Kapitel mit mindestens einer Szene im Umfang.',
    'Chapters with at least one scene in scope.',
  ],
  'def.sentences.lengthMedian': [
    'Median der Wörter je Satz. Nenner: alle Sätze im Umfang. Sätze ohne Wörter zählen nicht.',
    'Median of words per sentence. Denominator: all sentences in scope. Sentences without words do not count.',
  ],
  'def.sentences.lengthP90': [
    '90. Perzentil der Wörter je Satz (Nächster-Rang-Verfahren).',
    '90th percentile of words per sentence (nearest-rank method).',
  ],
  'def.sentences.lengthMean': [
    'Mittel der Wörter je Satz über alle Sätze im Umfang.',
    'Mean of words per sentence over all sentences in scope.',
  ],
  'def.sentences.lengthDeviation': [
    'Standardabweichung der Wörter je Satz.',
    'Standard deviation of words per sentence.',
  ],
  'def.sentences.longest': [
    'Der längste Satz im Umfang, mit seiner Fundstelle.',
    'The longest sentence in scope, with its place.',
  ],
  'def.speech.share': [
    'Anteil der Wörter in Rede am klassifizierten Text. Nenner: Wörter mit bekanntem Zustand (Rede oder Erzähltext). Nicht klassifizierte Wörter zählen weder zur Rede noch zum Erzähltext und werden getrennt ausgewiesen. Rede ohne Anführungszeichen (Gedankenstrich-Dialog, Rede nach Doppelpunkt) wird nur teilweise erkannt, etwa 7 von 10 Sätzen; nicht erkannte Rede zählt als Erzähltext.',
    'Share of words in dialogue among the classified text. Denominator: words with a known state (dialogue or narration). Unclassified words count neither as dialogue nor as narration and are shown separately. Speech without quotation marks (dash dialogue, speech after a colon) is recognised only in part, about 7 of 10 sentences; speech that is not recognised counts as narration.',
  ],
  'def.words.distinctForms': [
    'Anzahl verschiedener Wortformen (Schreibweise nach Kleinschreibung und Unicode-Normalisierung). Filter wirken auf die Zählung.',
    'Number of distinct word forms (case-folded, Unicode-normalised). Filters apply to the count.',
  ],
  'def.words.concentration': [
    'Größte Dichte einer Wortform in einem Fenster von Wörtern (Standard 1.000). Nenner: Wörter im Umfang.',
    'Highest density of a word form in one window of words (default 1,000). Denominator: words in scope.',
  ],
  'def.list.words': [
    'Wortformen mit Anzahl, Anteil und Dichte. Grundformen gibt es erst, wenn der Sprachkern sie liefert; Mehrdeutiges wird nicht zusammengefasst.',
    'Word forms with count, share and rate. Base forms appear once the language core provides them; ambiguous forms are not merged.',
  ],
  'def.list.ngrams': [
    'Wortgruppen aus zwei bis fünf Wörtern. Satz-, Rede- und Szenengrenzen beenden eine Gruppe; Satzzeichen zählen als Grenze.',
    'Word groups of two to five words. Sentence, speech and scene boundaries end a group; punctuation counts as a boundary.',
  ],
  'def.info': ['Erklärung der Kennzahl', 'Explanation of the figure'],
  'def.unknown': ['Keine Definition verfügbar.', 'No definition available.'],
  'def.version': ['Definition {version}', 'Definition {version}'],
  'def.unit': ['Einheit: {unit}', 'Unit: {unit}'],
});

/** @param {string} key */
export const hasAnalysisText = (key) => Object.hasOwn(ENTRIES, key);

/** All keys, in a fixed order (tests check that every key has two non-empty texts). */
export const analysisTextKeys = () => Object.keys(ENTRIES);

/**
 * Text of a key in a language. Unknown keys return the key itself, so a missing text is visible and never empty.
 * @param {string} key
 * @param {'de'|'en'} [language]
 * @param {Record<string, string|number>} [params]
 * @returns {string}
 */
export function analysisText(key, language = 'de', params = {}) {
  const entry = ENTRIES[key];
  if (!entry) return key;
  const template = language === 'en' ? entry[1] : entry[0];
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/**
 * Number text for a language: German uses a dot for thousands and a comma for decimals.
 * @param {number} value
 * @param {'de'|'en'} [language]
 * @param {number} [fractionDigits]
 */
export function formatNumber(value, language = 'de', fractionDigits = 0) {
  if (!Number.isFinite(value)) return analysisText('value.none', language);
  return new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', {
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: fractionDigits,
  }).format(value);
}
