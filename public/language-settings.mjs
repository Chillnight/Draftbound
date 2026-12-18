import { registerTranslation, uiLanguage } from './i18n.mjs';
import { getAllRuleMetadata } from '../language-engine/index.mjs';
import { translatedRuleTitle, translatedRuleExplanation, translatedScopeHint } from './language-i18n.mjs';
import { languageServiceDiagnostics } from './language-client.mjs';
import { grammarNotApplicableHint } from './grammar-status.mjs';
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
// PG-6 (Runde 2): LT-IDs bleiben nach der Migration unverändert und inert (DATENVERTRAG §8). Jede wird einzeln mit Status gezeigt.
export const INERT_REGEL_PRAEFIX = 'LT.';
export const NICHT_UEBERTRAGEN_STATUS = Object.freeze({
  de: 'nicht übertragen – bitte prüfen',
  en: 'not carried over – please review',
});
/** Inerte Regel-IDs der Ausnahmefläche: Regelausnahmen und projektbezogene Ausnahmen mit LT-ID. Reine Daten, ohne DOM. */
export function inerteRegelZeilen(disabledRules = [], ignoredIssues = []) {
  const zeilen = [];
  for (const id of disabledRules)
    if (typeof id === 'string' && id.startsWith(INERT_REGEL_PRAEFIX))
      zeilen.push({ id, scope: null, sceneId: null, expected: null });
  for (const item of ignoredIssues)
    if (item && typeof item.ruleId === 'string' && item.ruleId.startsWith(INERT_REGEL_PRAEFIX))
      zeilen.push({
        id: item.ruleId,
        scope: item.scope ?? null,
        sceneId: item.sceneId ?? null,
        expected: item.expected ?? null,
      });
  return zeilen;
}
function inerteAnzeige(parent, einstellungen) {
  const zeilen = inerteRegelZeilen(einstellungen.disabledRules, einstellungen.ignoredIssues);
  if (!zeilen.length) return;
  const liste = el('ul');
  liste.className = 'inert-rules';
  for (const zeile of zeilen) {
    const teile = [zeile.id];
    if (zeile.expected !== null) teile.push(`„${zeile.expected}“`);
    if (zeile.scope)
      teile.push(
        zeile.scope === 'scene' ? `${tr('Szene', 'Scene')} ${zeile.sceneId ?? ''}`.trim() : tr('Projekt', 'Project')
      );
    teile.push(tr(NICHT_UEBERTRAGEN_STATUS.de, NICHT_UEBERTRAGEN_STATUS.en));
    liste.append(el('li', teile.join(' – ')));
  }
  parent.append(liste);
}
export async function showLanguageSettings({
  getProject,
  client,
  openModal,
  field,
  formActions,
  changed,
  toast,
  close,
}) {
  const owner = getProject(),
    api = window.writingDesktop?.language,
    body = openModal(tr('Sprache & Prüfung', 'Language & checking')),
    form = el('form');
  form.className = 'modal-form';
  body.append(form);
  const loading = el('p', tr('Lese den lokalen Sprachdienststatus …', 'Reading local language service status …'));
  form.append(loading);
  let runtime;
  try {
    runtime = await api?.status();
  } catch {}
  loading.remove();
  if (!body.isConnected) return;
  const initial = {
    profile: 'FICTION',
    spelling: true,
    advancedGrammar: true,
    orthosGrammar: true,
    fantasyLexicon: true,
    styleChecks: false,
    fictionChecks: false,
    inlineChecks: true,
    authorStyle: false,
    historicalSpelling: 'off',
    dialectInDialogue: (owner?.languageSettings?.profile ?? 'FICTION') === 'FICTION',
    smartQuotes: true,
    smartTypography: true,
    quoteStyle: 'regional',
    disabledRules: [],
    ignoredIssues: [],
    ignoredSpellingWords: [],
    ignoredRegionalWords: [],
    ...owner?.languageSettings,
  };
  const ignoredSpellingWords = [...initial.ignoredSpellingWords],
    ignoredRegionalWords = [...initial.ignoredRegionalWords];
  const approvedNamePairs = (owner?.approvedNamePairs ?? []).map((pair) => [...pair]);
  if (owner) {
    const profile = field(form, tr('Prüfprofil', 'Checking profile'), 'select', initial.profile, {
      FICTION: tr('Belletristik', 'Fiction'),
      STANDARD: tr('Standard', 'Standard'),
      STRICT: tr('Streng', 'Strict'),
      CUSTOM: tr('Benutzerdefiniert', 'Custom'),
    });
    profile.name = 'profile';
    const preferences = [
      ['styleChecks', 'Stilhinweise', 'Style suggestions'],
      ['fictionChecks', 'Romanhinweise', 'Fiction suggestions'],
      ['inlineChecks', 'Beim Schreiben prüfen', 'Check while writing'],
      ['authorStyle', 'Autorenstil-Hinweise (optional, Standard aus)', 'Author style hints (optional, off by default)'],
    ];
    if (owner.language === 'en') preferences.splice(2, 0, ['fantasyLexicon', 'Fantasy-Wortschatz', 'Fantasy lexicon']);
    for (const [key, de, en] of preferences) {
      const label = el('label'),
        input = el('input');
      input.type = 'checkbox';
      input.name = key;
      input.checked = initial[key];
      label.append(input, document.createTextNode(tr(de, en)));
      form.append(label);
    }
    // M5 (E1): grammar checking exists for German only; English projects keep spelling and see this hint.
    if (owner.language === 'en') {
      const hint = el('p', grammarNotApplicableHint(uiLanguage()));
      hint.className = 'helper';
      form.append(hint);
    }
    if (owner.language?.startsWith('de-')) {
      const history = field(
        form,
        tr('Historische Schreibung erlauben', 'Allow historical spelling'),
        'select',
        initial.historicalSpelling,
        {
          off: tr('Aus', 'Off'),
          1996: tr('Schreibungen vor der Reform von 1996 erlauben', 'Allow spellings from before the 1996 reform'),
          1901: tr('Schreibungen vor der Reform von 1901 erlauben', 'Allow spellings from before the 1901 reform'),
        }
      );
      history.name = 'historicalSpelling';
      const dialectLabel = el('label'),
        dialect = el('input');
      dialect.type = 'checkbox';
      dialect.name = 'dialectInDialogue';
      dialect.checked = initial.dialectInDialogue;
      dialectLabel.append(
        dialect,
        document.createTextNode(tr('Dialekt in wörtlicher Rede tolerieren', 'Allow dialect in direct speech'))
      );
      form.append(dialectLabel);
    }
    const quoteLabel = el('label'),
      smartQuotes = el('input');
    smartQuotes.type = 'checkbox';
    smartQuotes.name = 'smartQuotes';
    smartQuotes.checked = initial.smartQuotes;
    quoteLabel.append(smartQuotes, document.createTextNode(tr('Intelligente Anführungszeichen', 'Smart quotes')));
    form.append(quoteLabel);
    const quoteStyle = field(form, tr('Zitatstil', 'Quote style'), 'select', initial.quoteStyle, {
      regional: tr('Landesübliche Anführungszeichen', 'Regional quotation marks'),
      guillemets: 'Guillemets »…«',
    });
    quoteStyle.name = 'quoteStyle';
    const typographyLabel = el('label'), smartTypography = el('input');
    smartTypography.type = 'checkbox';
    smartTypography.name = 'smartTypography';
    smartTypography.checked = initial.smartTypography;
    typographyLabel.append(smartTypography, document.createTextNode(tr(
      'Gedankenstriche und Auslassungspunkte automatisch setzen',
      'Insert dashes and ellipses as you type'
    )));
    form.append(typographyLabel);
  }
  form.append(
    el(
      'p',
      tr(
        'Alle Prüfungen bleiben lokal. Stil- und Satzbauhinweise sind Vorschläge; literarische Absicht und inhaltliche Logik lassen sich nicht zuverlässig automatisch beurteilen.',
        'All checks stay local. Style and grammar findings are suggestions; literary intent and narrative logic cannot be judged reliably automatically.'
      )
    )
  );
  const words = field(
    form,
    tr('Persönliches Wörterbuch – alle Projekte', 'Personal dictionary – all projects'),
    'textarea',
    (runtime?.preferences?.personalDictionary ?? client?.getPersonalWords() ?? []).join('\n')
  );
  words.rows = 7;
  words.disabled = !api;
  if (owner) {
    const categoryDetails = el('details');
    categoryDetails.append(el('summary', tr('Prüfkategorien', 'Checking categories')));
    for (const [key, de, en] of [
      ['SPELLING', 'Rechtschreibbefunde filtern', 'Filter spelling findings'],
      ['GRAMMAR', 'Grammatik', 'Grammar'],
      ['ORTHOGRAPHY', 'Orthografie', 'Orthography'],
      ['PUNCTUATION', 'Zeichensetzung', 'Punctuation'],
      ['TYPOGRAPHY', 'Typografie', 'Typography'],
      ['STYLE', 'Stil', 'Style'],
      ['FICTION_STYLE', 'Romanstil', 'Fiction style'],
      ['CONSISTENCY', 'Konsistenz', 'Consistency'],
    ]) {
      const label = el('label'),
        input = el('input');
      input.type = 'checkbox';
      input.name = 'category-' + key;
      input.checked = !(initial.disabledCategories ?? []).includes(key);
      label.append(input, document.createTextNode(tr(de, en)));
      categoryDetails.append(label);
    }
    form.append(el('p', tr('Die Prüfkategorien filtern Befunde; sie schalten die Prüfung selbst nicht ein oder aus.', 'Checking categories filter findings; they do not enable or disable checking itself.')));
    form.append(categoryDetails);
    const details = el('details'),
      summary = el('summary', tr('Regelausnahmen', 'Rule exceptions'));
    details.append(summary);
    const disabled = field(
      details,
      tr('Deaktivierte Regeln (eine ID pro Zeile)', 'Disabled rules (one ID per line)'),
      'textarea',
      initial.disabledRules.join('\n')
    );
    disabled.name = 'disabledRules';
    disabled.rows = 4;
    details.append(
      el(
        'p',
        tr(
          `${initial.ignoredIssues.length} projektbezogene Ausnahmen gespeichert.`,
          `${initial.ignoredIssues.length} project exceptions saved.`
        )
      )
    );
    inerteAnzeige(details, initial);
    const reset = el('button', tr('Gespeicherte Ausnahmen zurücksetzen', 'Reset saved exceptions'));
    reset.type = 'button';
    let resetIgnores = false;
    reset.onclick = () => {
      resetIgnores = true;
      reset.disabled = true;
    };
    details.append(reset);
    form.append(details);
    form.dataset.resetIgnores = 'false';
    reset.addEventListener('click', () => (form.dataset.resetIgnores = 'true'));
    const wordExceptions = el('details');
    wordExceptions.append(el('summary', tr('Ignorierte Wörter und Namenspaare', 'Ignored words and name pairs')));
    const pageSize = 100;
    const renderPageControls = (host, values, pageState, render) => {
      const pageCount = Math.max(1, Math.ceil(values.length / pageSize));
      pageState.index = Math.min(pageState.index, pageCount - 1);
      if (pageCount <= 1) return;
      const start = pageState.index * pageSize,
        end = Math.min(start + pageSize, values.length);
      const controls = el('div');
      controls.className = 'exception-list-pager';
      const previous = el('button', tr('Zurück', 'Previous'));
      previous.type = 'button';
      previous.disabled = pageState.index === 0;
      previous.addEventListener('click', () => {
        if (pageState.index > 0) {
          pageState.index--;
          render();
        }
      });
      const position = el('span', start + 1 + '–' + end + ' / ' + values.length);
      position.className = 'exception-list-position';
      const next = el('button', tr('Weiter', 'Next'));
      next.type = 'button';
      next.disabled = pageState.index >= pageCount - 1;
      next.addEventListener('click', () => {
        if (pageState.index < pageCount - 1) {
          pageState.index++;
          render();
        }
      });
      controls.append(previous, position, next);
      host.append(controls);
    };
    const renderWords = (host, values, regional, summary, pageState) => {
      summary.textContent =
        (regional ? tr('Regionale Varianten', 'Regional variants') : tr('Rechtschreibwörter', 'Spelling words')) +
        ' (' +
        values.length +
        ')';
      host.replaceChildren();
      const heading = el(
        'h3',
        regional ? tr('Regionale Varianten', 'Regional variants') : tr('Rechtschreibwörter', 'Spelling words')
      );
      heading.className = 'settings-subheading';
      host.append(heading);
      if (!values.length) {
        host.append(el('p', tr('Keine Einträge.', 'No entries.')));
        return;
      }
      const pageCount = Math.max(1, Math.ceil(values.length / pageSize));
      pageState.index = Math.min(pageState.index, pageCount - 1);
      const start = pageState.index * pageSize,
        list = el('ul');
      list.className = 'exception-word-list';
      values.slice(start, start + pageSize).forEach((word, offset) => {
        const index = start + offset,
          row = el('li'),
          text = el('span', word),
          remove = el('button', tr('Entfernen', 'Remove'));
        remove.type = 'button';
        remove.setAttribute('aria-label', tr('„' + word + '“ entfernen', 'Remove “' + word + '”'));
        remove.addEventListener('click', () => {
          values.splice(index, 1);
          renderWords(host, values, regional, summary, pageState);
        });
        row.append(text, remove);
        list.append(row);
      });
      host.append(list);
      renderPageControls(host, values, pageState, () => renderWords(host, values, regional, summary, pageState));
    };
    const addWordList = (values, regional) => {
      const section = el('details'),
        summary = el('summary'),
        rows = el('div'),
        pageState = { index: 0 };
      summary.textContent =
        (regional ? tr('Regionale Varianten', 'Regional variants') : tr('Rechtschreibwörter', 'Spelling words')) +
        ' (' +
        values.length +
        ')';
      section.append(summary, rows);
      section.addEventListener('toggle', () => {
        if (section.open) renderWords(rows, values, regional, summary, pageState);
      });
      wordExceptions.append(section);
    };
    addWordList(ignoredSpellingWords, false);
    addWordList(ignoredRegionalWords, true);
    const renderPairs = (pageState) => {
      pairSummary.textContent =
        tr('Bestätigte Namenspaare', 'Approved name pairs') + ' (' + approvedNamePairs.length + ')';
      pairRows.replaceChildren();
      if (!approvedNamePairs.length) {
        pairRows.append(el('p', tr('Keine Einträge.', 'No entries.')));
        return;
      }
      const pageCount = Math.max(1, Math.ceil(approvedNamePairs.length / pageSize));
      pageState.index = Math.min(pageState.index, pageCount - 1);
      const start = pageState.index * pageSize,
        list = el('ul');
      list.className = 'exception-word-list';
      approvedNamePairs.slice(start, start + pageSize).forEach((pair, offset) => {
        const index = start + offset,
          row = el('li'),
          text = el('span', pair[0] + ' ↔ ' + pair[1]),
          remove = el('button', tr('Entfernen', 'Remove'));
        remove.type = 'button';
        remove.setAttribute(
          'aria-label',
          tr(
            'Namenspaar „' + pair[0] + '“ und „' + pair[1] + '“ entfernen',
            'Remove name pair “' + pair[0] + '” and “' + pair[1] + '”'
          )
        );
        remove.addEventListener('click', () => {
          approvedNamePairs.splice(index, 1);
          renderPairs(pageState);
        });
        row.append(text, remove);
        list.append(row);
      });
      pairRows.append(list);
      renderPageControls(pairRows, approvedNamePairs, pageState, () => renderPairs(pageState));
    };
    const pairSection = el('details'),
      pairSummary = el('summary'),
      pairRows = el('div'),
      pairPageState = { index: 0 };
    pairSummary.textContent =
      tr('Bestätigte Namenspaare', 'Approved name pairs') + ' (' + approvedNamePairs.length + ')';
    pairSection.append(pairSummary, pairRows);
    pairSection.addEventListener('toggle', () => {
      if (pairSection.open) renderPairs(pairPageState);
    });
    wordExceptions.append(pairSection);
    form.append(wordExceptions);
  }
  const serviceWarning = el('p');
  serviceWarning.setAttribute('role', 'status');
  serviceWarning.hidden = true;
  form.append(serviceWarning);
  const diagnostics = el('details');
  diagnostics.append(el('summary', tr('Über die Language-Engine', 'About the language engine')));
  const rules = el('details');
  rules.append(el('summary', tr('Lokale Regelhilfe', 'Local rule help')));
  for (const rule of getAllRuleMetadata()) {
    const entry = el('details');
    entry.append(
      el('summary', rule.id + ' · ' + translatedRuleTitle(rule)),
      el('p', translatedRuleExplanation(rule)),
      el('p', rule.category + ' · ' + rule.autoFixSafety),
      ...(rule.checkScope === 'review' ? [el('p', translatedScopeHint(rule))] : [])
    );
    rules.append(entry);
  }
  form.append(rules);
  const report = el('pre');
  report.style.whiteSpace = 'pre-wrap';
  diagnostics.append(report);
  function renderDiagnostics(health, healthError) {
    const view = languageServiceDiagnostics(runtime, { health, healthError, language: uiLanguage() });
    serviceWarning.textContent = view.warning;
    serviceWarning.hidden = !serviceWarning.textContent;
    report.textContent = JSON.stringify(
      {
        engineVersion: '0.3.2',
        ruleBaseline: 'Rat für deutsche Rechtschreibung 2024',
        ...view,
      },
      null,
      2
    );
  }
  renderDiagnostics();
  if (api) {
    const retry = el('button', tr('Sprachdienst prüfen / neu starten', 'Check / restart language service'));
    retry.type = 'button';
    retry.onclick = async () => {
      retry.disabled = true;
      try {
        const health = await api.restart();
        runtime = await api.status();
        renderDiagnostics(health);
        // M5: the restart replaces the utility process (new incarnation, grammar core loaded again). Drop the configuration and the
        // results of the earlier process and check the open project again; the new results show the true grammar status.
        client?.invalidate?.();
        const active = getProject();
        if (active) client?.schedule?.(active);
      } catch (error) {
        runtime = await api.status().catch(() => runtime);
        renderDiagnostics(undefined, error);
      } finally {
        retry.disabled = false;
      }
    };
    diagnostics.append(retry);
  }
  form.append(diagnostics);
  formActions(form, async () => {
    try {
      const personalDictionary = [...new Set(words.value.split(/\s+/u).filter(Boolean))];
      if (personalDictionary.length > 20000 || personalDictionary.some((word) => word.length > 100))
        throw Error(tr('Maximal 20.000 Wörter mit je 100 Zeichen.', 'Maximum 20,000 words of 100 characters each.'));
      if (owner && owner !== getProject()) throw Error(tr('Das Projekt wurde gewechselt.', 'The project changed.'));
      const sameValue = (left, right) => JSON.stringify(left ?? []) === JSON.stringify(right ?? []),
        sameSet = (left, right) =>
          JSON.stringify([...new Set(left ?? [])].sort()) === JSON.stringify([...new Set(right ?? [])].sort());
      let settingsChanged = false,
        nextSettings;
      if (owner) {
        const disabledRules = [...new Set(form.elements.disabledRules.value.split(/\s+/u).filter(Boolean))];
        if (disabledRules.length > 2000 || disabledRules.some((id) => id.length > 150))
          throw Error(
            tr('Maximal 2.000 Regel-IDs mit je 150 Zeichen.', 'Maximum 2,000 rule IDs of 150 characters each.')
          );
        const disabledCategories = [
          'SPELLING',
          'GRAMMAR',
          'ORTHOGRAPHY',
          'PUNCTUATION',
          'TYPOGRAPHY',
          'STYLE',
          'FICTION_STYLE',
          'CONSISTENCY',
        ].filter((key) => !form.elements['category-' + key].checked);
        const validateWords = (values) => {
          if (
            values.length > 10000 ||
            values.some((word) => typeof word !== 'string' || word.length > 100 || word.normalize('NFC').length > 100)
          )
            throw Error(
              tr('Maximal 10.000 Wörter mit je 100 Zeichen.', 'Maximum 10,000 words of 100 characters each.')
            );
          return values.map((word) => word.normalize('NFC'));
        };
        const nextApprovedNamePairs = approvedNamePairs.map((pair) => {
          if (
            pair.length !== 2 ||
            pair.some(
              (name) => typeof name !== 'string' || !name || name.length > 100 || name !== name.normalize('NFC')
            )
          )
            throw Error(tr('Ein Namenspaar ist ungültig.', 'A name pair is invalid.'));
          return [...pair];
        });
        nextSettings = {
          ...initial,
          profile: form.elements.profile.value,
          disabledRules,
          disabledCategories,
          ignoredIssues: form.dataset.resetIgnores === 'true' ? [] : initial.ignoredIssues,
          ignoredSpellingWords: validateWords(ignoredSpellingWords),
          ignoredRegionalWords: validateWords(ignoredRegionalWords),
        };
        for (const key of ['styleChecks', 'fictionChecks', 'inlineChecks', 'authorStyle'])
          nextSettings[key] = form.elements[key].checked;
        nextSettings.fantasyLexicon = owner.language === 'en' ? form.elements.fantasyLexicon.checked : true;
        if (form.elements.historicalSpelling) nextSettings.historicalSpelling = form.elements.historicalSpelling.value;
        if (form.elements.dialectInDialogue) nextSettings.dialectInDialogue = form.elements.dialectInDialogue.checked;
        nextSettings.smartQuotes = form.elements.smartQuotes.checked;
        nextSettings.smartTypography = form.elements.smartTypography.checked;
        nextSettings.quoteStyle = form.elements.quoteStyle.value;
        nextSettings._approvedNamePairs = nextApprovedNamePairs;
        settingsChanged =
          !sameValue(initial.profile, nextSettings.profile) ||
          !sameSet(initial.disabledRules, nextSettings.disabledRules) ||
          !sameSet(initial.disabledCategories, nextSettings.disabledCategories) ||
          !sameValue(initial.ignoredIssues, nextSettings.ignoredIssues) ||
          !sameValue(initial.ignoredSpellingWords, nextSettings.ignoredSpellingWords) ||
          !sameValue(initial.ignoredRegionalWords, nextSettings.ignoredRegionalWords) ||
          !sameValue(initial.historicalSpelling, nextSettings.historicalSpelling) ||
          !sameValue(initial.dialectInDialogue, nextSettings.dialectInDialogue) ||
          !sameValue(initial.smartQuotes, nextSettings.smartQuotes) ||
          !sameValue(initial.smartTypography, nextSettings.smartTypography) ||
          !sameValue(initial.quoteStyle, nextSettings.quoteStyle) ||
          ['fantasyLexicon', 'styleChecks', 'fictionChecks', 'inlineChecks', 'authorStyle'].some(
            (key) => initial[key] !== nextSettings[key]
          );
      }
      const currentPreferences = runtime?.preferences;
      const currentDictionary = currentPreferences?.personalDictionary ?? client?.getPersonalWords?.() ?? [];
      const dictionaryChanged = !sameValue(currentDictionary, personalDictionary);
      const runtimePreferencesChanged = !!api && (!currentPreferences || dictionaryChanged);
      if (runtimePreferencesChanged) await api.setPreferences({ personalDictionary });
      const settingsCommitted = !!owner && owner === getProject() && settingsChanged;
      const approvedPairsChanged =
        !!owner &&
        owner === getProject() &&
        !sameValue(owner.approvedNamePairs ?? [], nextSettings?._approvedNamePairs ?? approvedNamePairs);
      if (settingsCommitted) {
        const { _approvedNamePairs: _ignored, ...cleanSettings } = nextSettings;
        owner.languageSettings = cleanSettings;
      }
      if (approvedPairsChanged) owner.approvedNamePairs = nextSettings._approvedNamePairs;
      if (settingsCommitted || approvedPairsChanged) changed();
      if (dictionaryChanged)
        await client?.setPersonalWords(personalDictionary, { invalidateConfiguration: !settingsCommitted });
      if (runtimePreferencesChanged && !settingsCommitted && !dictionaryChanged) client?.invalidate?.();
      close({ refreshAnnotations: settingsCommitted || approvedPairsChanged || dictionaryChanged });
      const activeOwner = getProject();
      if (
        activeOwner &&
        (settingsCommitted ||
          approvedPairsChanged ||
          (owner === activeOwner && runtimePreferencesChanged) ||
          dictionaryChanged)
      )
        client?.schedule?.(activeOwner);
    } catch (error) {
      toast(error.message);
    }
  });
}
