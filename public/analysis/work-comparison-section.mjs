import { analysisText } from './analysis-i18n.mjs';
import { element, labelled } from './dom-helpers.mjs';
import { baseLanguage, editionById, EDITIONS, hasWordProfile, quotient, speechState } from './work-comparison-data.mjs';
import { comparisonStatus, dashboardTables, profileColumns, rhythmTable, textTools } from './work-comparison-tables.mjs';

export function comparisonLink(doc, section, label, action) {
  return element(doc, 'button', { className: 'analysis-secondary', text: label,
    attrs: { type: 'button', 'data-comparison-open': section, 'data-focus-key': 'comparison:' + section },
    on: { click: action } });
}

function editionSelect(doc, id, label, model, slot, t) {
  const select = element(doc, 'select', { on: { change: () => model.choose(slot, select.value) } });
  if (slot === 'secondary') select.append(element(doc, 'option', { text: t('none'), attrs: { value: '' } }));
  for (const book of EDITIONS) select.append(element(doc, 'option', { text: book.title, attrs: { value: book.id } }));
  return {
    select, label: labelled(doc, id, label, select),
    reflect() {
      select.value = model[slot];
      if (slot === 'secondary') for (const option of select.children) option.disabled = option.getAttribute('value') === model.primary;
    },
  };
}

function diagnostic(doc, book, tools, language) {
  const { t, number } = tools;
  const items = [];
  if (book.author) items.push(element(doc, 'strong', { text: book.title }), element(doc, 'p', { text: [book.author, book.edition].join(' · ') }));
  if (book.author && !hasWordProfile(book)) {
    items.push(element(doc, 'p', { text: t(book.schemaVersion ? 'incompatible' : 'missing') }));
    return items;
  }
  if (book.measuredOn) items.push(element(doc, 'p', { text: [t('origin'), t('editionScope'), t('measured', { date: book.measuredOn })].join(' · ') }));
  const gap = book.quoteAudit?.narrationWordsInsideMultilineQuotes;
  if (Number.isSafeInteger(gap) && book.words > 0) items.push(element(doc, 'p', { text: t('quoteAudit', { n: number(gap), share: number(quotient(gap, book.words, 100), 2) }) }));
  if (language === 'de' && book.speechNote) items.push(element(doc, 'p', { text: book.speechNote }));
  if (speechState(book) === 'limited') items.push(element(doc, 'p', { text: t('diagnostic', {
    speech: number(book.speechWords), narration: number(book.narrationWords), unknown: number(book.unknownWords), segments: number(book.speechSegments),
  }) }));
  if (book.credit) {
    items.push(element(doc, 'small', { text: [book.release, book.record, book.sentenceRule, book.bands, book.speechRule, book.tagRule].join(' · ') }));
    items.push(element(doc, 'p', { text: book.credit }));
    for (const [url, label] of [[book.sourceUrl, book.record], [book.releaseUrl, book.release], [book.licenseUrl, 'CC BY 4.0']]) {
      items.push(element(doc, 'a', { text: label, attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' } }), ' ');
    }
  }
  return items;
}

function exactFigures(doc, model, book, language, manuscriptLanguage) {
  const { t, number, percent } = textTools(language);
  const local = model.exact;
  const key = model.word;
  if (!key) return [element(doc, 'p', { text: t('enterWord') })];
  const list = element(doc, 'dl', { className: 'analysis-exact-values' });
  const put = (label, value, id) => list.append(element(doc, 'dt', { text: label }), element(doc, 'dd', { text: value, attrs: { 'data-edition': id } }));
  const valid = local.status === 'current' && local.key === key &&
    local.indexVersion === 3 && local.wordRule === 'word-pattern-1' && local.normalizationVersion === 'fold-form-1' &&
    local.selectionPolicy === 'included-manuscript-all-registers-1';
  const display = (n, denominator) => percent(n, denominator) + ' (' + number(n) + ' / ' + number(denominator) + ')';
  put(t('own'), valid ? local.denominator > 0 ? display(local.numerator, local.denominator) : t('empty') :
    local.status === 'current' ? t('incompatible') : comparisonStatus(local, t), 'manuscript');
  const sameLanguage = baseLanguage(valid ? local.language : manuscriptLanguage) === baseLanguage(book.language);
  const compatible = hasWordProfile(book) && sameLanguage;
  const known = compatible && Object.hasOwn(book.formCounts, key);
  put(book.title, !book.schemaVersion ? t('missing') : !compatible ? t('incompatible') : !known ? t('missingWord') :
    display(book.formCounts[key], book.words), book.id);
  if (valid && local.denominator > 0 && known) put(t('delta'),
    number(100 * (local.numerator / local.denominator - book.formCounts[key] / book.words), 4, true), 'difference');
  return [list];
}

/** Stable controls and disclosures. Only the results subtree changes when an asynchronous answer arrives. */
export function createComparisonSection({ document: doc, model, language, manuscriptLanguage, section, onOpen, isVisible, returnToWord }) {
  const tools = textTools(language);
  const { t } = tools;
  const work = section === 'workComparison';
  const lexical = section === 'words';
  const root = element(doc, work ? 'section' : 'details', { className: 'analysis-comparison', attrs: { 'data-comparison-section': section } });
  const heading = work ? analysisText('section.workComparison', language) : t(lexical ? 'wordLink' : 'rhythmLink');
  root.append(element(doc, work ? 'h2' : 'summary', { text: heading, className: work ? 'analysis-heading' : '' }));
  const scope = element(doc, 'p', { className: 'analysis-muted', text: t('scope') });
  const rowContext = element(doc, 'p', { className: 'analysis-muted', attrs: { hidden: true } });
  const primary = editionSelect(doc, work ? 'analysis-work-primary' : 'analysis-' + section + '-edition', t('primary'), model, 'primary', t);
  const controls = element(doc, lexical ? 'form' : 'div', { className: 'analysis-comparison-controls' });
  let input;
  if (lexical) {
    input = element(doc, 'input', { attrs: { type: 'text', maxlength: 100, list: 'analysis-measured-forms', autocomplete: 'off' } });
    input.value = model.word;
    const suggestions = [...new Set(EDITIONS.flatMap((book) => Object.keys(book.formCounts ?? {})))];
    const datalist = element(doc, 'datalist', { attrs: { id: 'analysis-measured-forms' } },
      suggestions.map((key) => element(doc, 'option', { attrs: { value: key } })));
    controls.append(labelled(doc, 'analysis-exact-key', t('wordKey'), input), datalist);
    const commit = () => { rowContext.hidden = true; model.setWord(input.value); };
    controls.addEventListener('submit', (event) => { event.preventDefault(); commit(); });
    input.addEventListener('change', commit);
  }
  controls.append(primary.label);
  const secondary = work ? editionSelect(doc, 'analysis-work-secondary', t('secondary'), model, 'secondary', t) : null;
  if (secondary) controls.append(secondary.label);
  if (lexical) controls.append(element(doc, 'button', { className: 'analysis-secondary', text: t('lookup'), attrs: { type: 'submit' } }));
  const results = element(doc, 'div', { className: 'analysis-comparison-results' });
  const info = element(doc, 'details', { className: 'analysis-comparison-provenance' }, [element(doc, 'summary', { text: t('editions') })]);
  const provenance = element(doc, 'div');
  info.append(provenance);
  root.append(scope, element(doc, 'p', { className: 'analysis-muted', text: t(lexical ? 'lexicalScope' : 'privacy') }), rowContext, controls, results);
  if (work) root.append(element(doc, 'div', { className: 'analysis-comparison-controls' }, [
    comparisonLink(doc, 'words', t('wordLink'), () => onOpen('words', 'sagte')),
    comparisonLink(doc, 'rhythm', t('rhythmLink'), () => onOpen('rhythm')),
  ]));
  let sourceKey;
  const back = element(doc, 'button', { className: 'analysis-secondary', text: t('returnWord'), attrs: { type: 'button', hidden: true },
    on: { click: () => { root.open = false; returnToWord?.(sourceKey); } } });
  if (lexical) root.append(back);
  root.append(info);

  function paint() {
    if (!isVisible() || (!work && !root.open)) return;
    primary.reflect();
    secondary?.reflect();
    const books = [editionById(model.primary), ...(work && model.secondary ? [editionById(model.secondary)] : [])];
    const columns = profileColumns(model.profile, books, language, manuscriptLanguage);
    results.replaceChildren(...(work ? dashboardTables(doc, columns, language) :
      lexical ? exactFigures(doc, model, books[0], language, manuscriptLanguage) : rhythmTable(doc, columns, language)));
    const limited = columns.filter(({ book, note }) => !note && speechState(book) === 'limited');
    if (work) for (const column of limited) {
      results.append(element(doc, 'p', { text: column.title + ' · ' + t('limited') + '. ' + t('quoteAudit', {
        n: tools.number(column.book.quoteAudit.narrationWordsInsideMultilineQuotes),
        share: tools.number(quotient(column.book.quoteAudit.narrationWordsInsideMultilineQuotes, column.book.words, 100), 2),
      }) }));
    }
    const items = [element(doc, 'p', { text: t('method') })];
    if (work && model.profile.profile && speechState(model.profile.profile) === 'limited') {
      items.push(element(doc, 'strong', { text: t('own') }), ...diagnostic(doc, model.profile.profile, tools, language));
    }
    for (const book of books) items.push(element(doc, 'section', {}, diagnostic(doc, book, tools, language)));
    provenance.replaceChildren(...items);
  }

  if (!work) root.addEventListener('toggle', () => { model.showDetail(section, root.open); paint(); });
  const unsubscribe = model.subscribe(paint);
  paint();
  return { element: root, paint, dispose: unsubscribe,
    open(key, context) {
      if (!work) root.open = true;
      if (lexical && key) { input.value = key; model.setWord(key); }
      rowContext.textContent = context ? t('rowScope', { context }) : '';
      rowContext.hidden = !context;
      sourceKey = key;
      back.hidden = !context;
      if (!work) model.showDetail(section, true);
      paint();
      (input ?? primary.select).focus();
    },
  };
}
