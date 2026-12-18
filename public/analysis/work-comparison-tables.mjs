import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { BAND_LABELS, REPORTING_FORMS, baseLanguage, hasRhythm, hasWordProfile, numberText, overlap, quotient, speechState } from './work-comparison-data.mjs';

export function comparisonStatus(reply, t) {
  if (reply?.reason === 'language') return t('incompatible');
  if (reply?.reason === 'empty-scope') return t('empty');
  return t(({ idle: 'loading', updating: 'loading', stale: 'stale', partial: 'partial', unsupported: 'incompatible' })[reply?.status] ?? 'unavailable');
}

export function textTools(language) {
  const t = (key, params) => analysisText(`work.${key}`, language, params);
  const number = (value, digits = 4, signed = false) => numberText(value, language, digits, signed);
  const percent = (n, denominator) => {
    const value = quotient(n, denominator, 100);
    return value === null ? '—' : number(value) + ' %';
  };
  return { t, number, percent };
}

function table(doc, caption, group, books, rows, measureLabel) {
  const node = element(doc, 'table', { className: 'analysis-comparison-table', attrs: { 'data-compare-group': group } });
  const head = element(doc, 'tr', {}, [element(doc, 'th', { text: measureLabel, attrs: { scope: 'col' } }),
    ...books.map((book) => element(doc, 'th', { text: book.title, attrs: { scope: 'col' } }))]);
  const body = element(doc, 'tbody');
  for (const [id, label, measure] of rows) {
    const row = element(doc, 'tr', { attrs: { 'data-metric': id } }, [element(doc, 'th', { text: label, attrs: { scope: 'row' } })]);
    for (const column of books) {
      const [value, detail] = column.note ? [column.note] : measure(column.book, column.id);
      row.append(element(doc, 'td', { attrs: { 'data-edition': column.id } }, [
        element(doc, 'span', { className: 'analysis-compact-label', text: column.title, attrs: { 'aria-hidden': 'true' } }),
        element(doc, 'strong', { text: value }), detail ? element(doc, 'small', { text: detail }) : null,
      ]));
    }
    body.append(row);
  }
  node.append(element(doc, 'caption', { text: caption }), element(doc, 'thead', {}, [head]), body);
  return node;
}

export function profileColumns(profileReply, editions, language, manuscriptLanguage) {
  const { t } = textTools(language);
  const own = profileReply.status === 'current' ? profileReply.profile : null;
  return [{ title: t('own'), id: 'manuscript', book: own, note: own ? null : comparisonStatus(profileReply, t) },
    ...editions.map((book) => ({
      title: book.title, id: book.id, book,
      note: !book.schemaVersion ? t('missing') : !hasWordProfile(book) ||
        baseLanguage(book.language) !== baseLanguage(manuscriptLanguage) ? t('incompatible') : null,
    }))];
}

export function dashboardTables(doc, columns, language) {
  const { t, number, percent } = textTools(language);
  const own = columns[0].book;
  const classified = (b) => b.speechWords + b.narrationWords;
  const low = (b) => quotient(classified(b), b.words) < .9;
  const usable = (b) => speechState(b) === 'measured' && Number.isSafeInteger(b.quoteAudit?.narrationWordsInsideMultilineQuotes) && classified(b) > 0 && !low(b);
  const measured = columns.slice(1).filter((column) => !column.note);
  const output = [];
  if (own && own.words === 0) output.push(element(doc, 'p', { text: t('empty') }));
  const counted = measured.find(({ book }) => Number.isInteger(book.formCounts?.sagte));
  if (counted && own?.words && Number.isInteger(own.formCounts?.sagte)) {
    output.push(element(doc, 'p', { className: 'analysis-comparison-reading', text: t('reading', {
      own: number(quotient(own.formCounts.sagte, own.words, 1000), 2), other: number(quotient(counted.book.formCounts.sagte, counted.book.words, 1000), 2), title: counted.title,
    }) }));
  }
  const speechEdition = measured.find(({ book }) => usable(book));
  if (speechEdition && own && usable(own)) output.push(element(doc, 'p', { text: t('speechReading', {
    own: number(quotient(own.speechWords, classified(own), 100), 1),
    other: number(quotient(speechEdition.book.speechWords, classified(speechEdition.book), 100), 1), title: speechEdition.title,
  }) }));
  const speech = [
    ['speechShare', (b) => [percent(b.speechWords, classified(b)), t('classified', { n: number(b.speechWords), d: number(classified(b)) })]],
    ['passages', (b) => [number(quotient(b.speechSegments, b.words, 1000), 2), t('nPassages', { n: number(b.speechSegments) })]],
    ['passageSize', (b) => [number(quotient(b.speechWords, b.speechSegments), 2), t('nPassages', { n: number(b.speechSegments) })]],
    ['coverage', (b) => [percent(classified(b), b.words), t('unknown', { n: number(b.unknownWords) })]],
  ].map(([key, measure]) => [key, t(key), (b) => {
    const status = speechState(b);
    if (status !== 'measured') return [t(status === 'limited' ? 'limited' : 'unavailable')];
    const [value, detail] = measure(b);
    return [value, [detail, low(b) ? t('lowCoverage') : null].filter(Boolean).join(' · ')];
  }]);
  output.push(table(doc, t('speech'), 'speech', columns, speech, t('metric')));
  const forms = REPORTING_FORMS.map((key) => [key, key, (b) => {
    const count = b.formCounts?.[key];
    if (!Number.isSafeInteger(count)) return [t('unavailable')];
    const status = speechState(b);
    const tagged = b.tagFormCounts?.[key];
    const detail = [t('occurrences', { n: number(count) })];
    if (status === 'limited') detail.push(t('limitedTags'));
    else if (status === 'measured' && b.tagRule === 'dialog-tags-1' && Number.isSafeInteger(tagged)) detail.push(t('tags', { n: number(tagged) }));
    return [number(quotient(count, b.words, 1000), 2), detail.join(' · ')];
  }]);
  output.push(table(doc, t('forms') + ' · ' + t('perThousand'), 'forms', columns, forms, t('metric')));
  const sentenceRow = (n, b) => [percent(n, b.sentences), t('sentences', { n: number(n) })];
  const rhythm = [
    ['mean', (b) => [number(quotient(b.words, b.sentences), 2), t('sentences', { n: number(b.sentences) })]],
    ['shortSentences', (b) => sentenceRow(b.counts[0] + b.counts[1], b)],
    ['longSentences', (b) => sentenceRow(b.counts[4], b)],
    ['overlap', (b, id) => {
      if (id === 'manuscript') return [t('base')];
      const score = overlap(own, b);
      if (score !== null) return [number(score, 1) + ' %'];
      return [columns[0].note ?? t(own?.sentences === 0 ? 'empty' : 'short')];
    }],
    ['extent', (b) => [number(b.words)]],
  ].map(([key, measure]) => [key, t(key), (b, id) => hasRhythm(b) ? measure(b, id) : [t('incompatible')]]);
  output.push(table(doc, t('rhythm'), 'rhythm', columns, rhythm, t('metric')));
  return output;
}

export function rhythmTable(doc, columns, language) {
  const { t, number, percent } = textTools(language);
  const [own, edition] = columns;
  const reference = edition.note ? null : edition.book;
  const score = overlap(own.book, reference);
  const note = own.note ?? edition.note ?? (own.book?.words === 0 ? t('empty') :
    !hasRhythm(reference) || !hasRhythm(own.book) ? t('incompatible') : score === null ? t('short') : null);
  const items = [element(doc, 'p', { className: 'analysis-comparison-reading', text: note ?? t('overlap') + ' · ' + number(score, 1) + ' %' })];
  const difference = { id: 'difference', title: t('delta'), note: own.note ?? edition.note };
  const rows = BAND_LABELS.map((label, index) => ['band-' + index, label, (book, id) => {
    if (id === 'difference') {
      if (!hasRhythm(own.book) || !hasRhythm(reference) || !own.book.sentences || !reference.sentences) return ['—'];
      return [number(100 * (own.book.counts[index] / own.book.sentences - reference.counts[index] / reference.sentences), 2, true)];
    }
    return hasRhythm(book) ? [percent(book.counts[index], book.sentences), number(book.counts[index]) + ' / ' + number(book.sentences)] : [t('incompatible')];
  }]);
  items.push(table(doc, t('overlap'), 'bands', [...columns, difference], rows, t('band')));
  if (own.book && reference) items.push(element(doc, 'p', { text: t('relativeExtent') + ' · ' + percent(own.book.words, reference.words) +
    ' (' + number(own.book.words) + ' / ' + number(reference.words) + ')' }));
  items.push(element(doc, 'p', { className: 'analysis-muted', text: t('rationale') }));
  return items;
}
