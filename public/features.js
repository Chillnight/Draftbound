import { createWordPattern, stripWordFormatCharacters } from '../language-engine/lexicons.mjs';
import { syncScenesFromChapter, syncChapterFromScenes } from './project-tools.mjs';
import { applyIssue } from './review-tools.mjs';
import { getRuleMetadata } from './language-engine/index.mjs';
import { registerTranslation, uiLanguage } from './i18n.mjs';
import { orthosMessage, translatedRuleExplanation, translatedRuleTitle } from './language-i18n.mjs';
import { attachReviewPanel } from './review-panel.mjs';
import { findingKindLabel, findingLabel, reviewFilterMatches, selectableFormatting } from './language-chunks.mjs'; // PG-5 Runde 2 (P5-03): Beschriftung von Option, Hinweis und Stil
import { mountImportDialog } from './import-preview.mjs';
import {
  MANUAL_REVIEW_EDIT_INTENT,
  MAX_MANUAL_REVIEW_REPLACEMENT_LENGTH,
  validateManualReviewEdit,
} from './manual-review-edit.mjs';
import { grammarNotApplicableHint, grammarStatusOf, withoutGrammarUnavailableText } from './grammar-status.mjs'; // M5: neutraler Grammatikstatus
import {
  commitReviewCandidate,
  findingForVerification,
  mergeReviewedScenes,
  orderReviewItems,
  removeAppliedFindings,
  undoReviewCommit,
  oppositeReviewCommit,
} from './review-state.mjs';
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const node = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
function confirmsReviewSceneScope(result, sceneIds) {
  const confirmed = result?.reviewSceneIds;
  return (
    Array.isArray(confirmed) &&
    confirmed.length === sceneIds.length &&
    new Set(confirmed).size === confirmed.length &&
    sceneIds.every((id) => confirmed.includes(id))
  );
}
const labels = { spelling: 'Rechtschreibung', formatting: 'Formatierung', grammar: 'Satzbau', style: 'Stil' };
// W6-Stressfix F4: reine Zähllogik für den F7-Prüfdialog (kein DOM). Sie trennt die Gesamtzahl des Prüflaufs,
// die übernommenen Befunde und die gerenderten Karten. Die Grenzen 2.000 (Übertragung) und 200 (Karten) bleiben unverändert.
export const REVIEW_CARD_LIMIT = 200;
const REVIEW_CATEGORIES = ['spelling', 'formatting', 'grammar', 'style'];
const SPELLING_WORD = createWordPattern({ whole: true });
const REVIEW_CATEGORY_NAMES = {
  de: { spelling: 'Rechtschreibung', formatting: 'Formatierung', grammar: 'Satzbau und Zeichensetzung', punctuation: 'Zeichensetzung', style: 'Stil' },
  en: { spelling: 'Spelling', formatting: 'Formatting', grammar: 'Grammar and punctuation', punctuation: 'Punctuation', style: 'Style' },
};
const reviewFormatters = { de: new Intl.NumberFormat('de-DE'), en: new Intl.NumberFormat('en-US') };
const reviewCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
const reviewFormat = (value, en) => (en ? reviewFormatters.en : reviewFormatters.de).format(value);
// Registriert beide Sprachfassungen über tr(), damit ein Sprachwechsel im offenen Dialog den Text mitführt.
const reviewTr = (build) => tr(build(false), build(true));

// received: Zahl der tatsächlich übernommenen Befunde. Liefert total (Gesamtzahl des Prüflaufs), returned (übernommen),
// truncated (Liste gekürzt) und lowerBound (total ist nur eine Untergrenze). Gesamtzahl: summary.totalIssues (Desktop),
// sonst summary.issues (Browser/Legacy), sonst die vorhandene Zahl. Nie kleiner als die vorhandene Zahl.
export function normalizeReviewCounts(result, received = 0) {
  const summary = result?.summary && typeof result.summary === 'object' ? result.summary : {};
  const present = reviewCount(received) ?? 0;
  const returned = present; // Count actual carried findings, not a contradictory summary.
  let total = reviewCount(summary.totalIssues) ?? reviewCount(summary.issues),
    lowerBound = summary.totalIsLowerBound === true; // W6-Stressfix F4: Untergrenze des Prüflaufs
  if (total === undefined) {
    total = present;
    lowerBound = lowerBound || summary.truncated !== false;
  }
  if (total < returned) {
    total = returned;
    lowerBound = true;
  }
  const categories = Object.fromEntries(REVIEW_CATEGORIES.map((kind) => [kind, reviewCount(summary[kind])]));
  // PG-5 Runde 2 (P5-03): Optionen und Hinweise werden getrennt gezählt; sie fehlen, wenn der Lauf sie nicht ausweist.
  const findingKinds =
    summary.option !== undefined || summary.hint !== undefined
      ? { option: reviewCount(summary.option) ?? 0, hint: reviewCount(summary.hint) ?? 0 }
      : undefined;
  // PG-7 (Z4): Zahl der wahrscheinlichen Fehler; sie fehlt, wenn der Lauf keine ausweist.
  const probableErrors = reviewCount(summary.probableErrors);
  return {
    total,
    returned,
    truncated: lowerBound || summary.truncated === true || total > returned,
    lowerBound,
    categories,
    ...(findingKinds ? { findingKinds } : {}),
    ...(probableErrors ? { probableErrors } : {}),
  };
}

// Statuszeile des letzten Prüflaufs (ohne Begrenzungs-, Anbieter- und Szenenhinweise).
function reviewStatusBase(counts, en = false) {
  const n = reviewFormat(counts.total, en),
    bound = counts.lowerBound;
  if (en) {
    if (!counts.total)
      return bound ? 'A reliable total is unavailable; 0 findings were included.' : 'The check found no findings.';
    if (bound) return `The check found at least ${n} findings.`;
    return counts.total === 1 ? 'The check found 1 finding.' : `The check found ${n} findings.`;
  }
  if (!counts.total)
    return bound
      ? 'Keine verlässliche Gesamtzahl verfügbar; 0 Hinweise wurden übernommen.'
      : 'Im Prüflauf wurden keine Hinweise gefunden.';
  if (bound) return `Im Prüflauf wurden mindestens ${n} Hinweise gefunden.`;
  return counts.total === 1 ? 'Im Prüflauf wurde 1 Hinweis gefunden.' : `Im Prüflauf wurden ${n} Hinweise gefunden.`;
}

// PG-7 (G34, Z4): wahrscheinliche Fehler stehen in eigenem Satz und zählen nicht als sichere Fehler.
function reviewProbableNote(counts, en = false) {
  const n = counts.probableErrors ?? 0;
  if (!n) return '';
  if (en)
    return ` Of these, ${reviewFormat(n, true)} ${n === 1 ? 'is a probable error' : 'are probable errors'} (not certain).`;
  return ` Davon ${n === 1 ? 'ist' : 'sind'} ${reviewFormat(n, false)} ${n === 1 ? 'wahrscheinlicher Fehler' : 'wahrscheinliche Fehler'} (nicht sicher).`;
}
// PG-5 Runde 2 (P5-03): Optionen und Hinweise sind keine Fehler; ihre Zahl steht als eigener Satz nach der Gesamtzahl.
function reviewNotErrorsNote(counts, en = false) {
  const fk = counts.findingKinds;
  if (!fk) return '';
  const parts = [];
  if (fk.option > 0)
    parts.push(
      en
        ? `${reviewFormat(fk.option, true)} ${fk.option === 1 ? 'option' : 'options'}`
        : `${reviewFormat(fk.option, false)} ${fk.option === 1 ? 'Option' : 'Optionen'}`
    );
  if (fk.hint > 0)
    parts.push(
      en
        ? `${reviewFormat(fk.hint, true)} ${fk.hint === 1 ? 'hint' : 'hints'}`
        : `${reviewFormat(fk.hint, false)} ${fk.hint === 1 ? 'Hinweis' : 'Hinweise'}`
    );
  if (!parts.length) return '';
  if (fk.option + fk.hint === 1)
    return en ? ` Of these, ${parts[0]} is not an error.` : ` Davon ist ${parts[0]} kein Fehler.`;
  return en ? ` Of these, ${parts.join(' and ')} are not errors.` : ` Davon sind ${parts.join(' und ')} keine Fehler.`;
}
// Statuszeile: Hauptsatz plus Satz zu Optionen und Hinweisen (PG-5 Runde 2).
export function reviewStatusText(counts, en = false) {
  return reviewStatusBase(counts, en) + reviewProbableNote(counts, en) + reviewNotErrorsNote(counts, en);
}

// M5 (E1, E2): Satz zum Grammatikstatus des Prüflaufs. Ohne Kern ist das Ergebnis unvollständig und nie ein Freispruch; in englischen
// Projekten steht der Hinweis, dass die Grammatikprüfung nur für Deutsch gilt. Sonst bleibt der Satz leer.
export function reviewGrammarNote(grammar, counts, en = false) {
  if (grammar === 'unavailable') {
    if (counts?.total)
      return en
        ? ' Grammar checking was unavailable, so the result is incomplete.'
        : ' Die Grammatikprüfung war nicht verfügbar; das Ergebnis ist unvollständig.';
    return en
      ? ' Warning: grammar checking was unavailable. The result is incomplete and does not show that the text is free of errors.'
      : ' Achtung: Die Grammatikprüfung war nicht verfügbar. Das Ergebnis ist unvollständig und zeigt nicht, dass der Text fehlerfrei ist.';
  }
  if (grammar === 'not-applicable') return ` ${grammarNotApplicableHint(en ? 'en' : 'de')}.`;
  return '';
}

// M5 (E2): Hauptsatz der F7-Zeile. Ohne Kern und ohne Treffer steht die Warnung allein und vorn, nie ein „keine Hinweise gefunden“,
// das wie ein Freispruch gelesen würde. Mit Treffern bleibt der Hauptsatz, die Warnung folgt.
export function reviewStatusLine(counts, grammar, en = false) {
  const note = reviewGrammarNote(grammar, counts, en);
  if (grammar === 'unavailable' && !counts?.total) return note.trim();
  return reviewStatusText(counts, en) + note;
}

// W6-Stressfix F3: aggregierter Diagnosehinweis zu überlangen Wörtern. Kein Anbieterausfall; eine Zeile für alle Wörter.
// Koordinator: Ohne gültige Anzahl (F7 summiert je Prüfabschnitt, ein Riesenwort zählt dort mehrfach) ohne Zahl.
export function reviewLongWordNote(count, en = false) {
  if (!Number.isSafeInteger(count) || count < 1)
    return en
      ? 'Overlong words (over 100 characters) were not spell-checked.'
      : 'Überlange Wörter (über 100 Zeichen) wurden nicht rechtschreibgeprüft.';
  const n = reviewFormat(count, en);
  if (en)
    return count === 1 ? `${n} overlong word was not spell-checked.` : `${n} overlong words were not spell-checked.`;
  return count === 1
    ? `${n} überlanges Wort wurde nicht rechtschreibgeprüft.`
    : `${n} überlange Wörter wurden nicht rechtschreibgeprüft.`;
}

// Fußzeile der Kartenliste. Ungekürzt erscheint nur ein Hinweis bei mehr als cardLimit Karten; gekürzt nennt die
// übernommene Zahl und die Gesamtzahl des Prüflaufs. Mit Prüfart wird die verfügbare Liste getrennt von der Prüflaufzahl genannt.
export function reviewListNote({
  counts,
  visible,
  kind = 'all',
  kindTransported = 0,
  cardLimit = REVIEW_CARD_LIMIT,
  en = false,
}) {
  const f = (value) => reviewFormat(value, en),
    lang = en ? 'en' : 'de';
  const again = en
    ? 'Correct or ignore these and check again.'
    : 'Korrigiere oder ignoriere diese und prüfe dann erneut.';
  if (!counts.truncated) {
    if (visible <= cardLimit) return '';
    return en
      ? `The first ${f(cardLimit)} of ${f(visible)} findings are shown. ${again}`
      : `Die ersten ${f(cardLimit)} von ${f(visible)} Hinweisen werden angezeigt. ${again}`;
  }
  const shown = Math.min(visible, cardLimit);
  const total = (counts.lowerBound ? (en ? 'at least ' : 'mindestens ') : '') + f(counts.total);
  const name = REVIEW_CATEGORY_NAMES[lang][kind];
  if (!name) {
    const shownText = en
      ? shown === 1
        ? '1 finding is shown'
        : `${f(shown)} findings are shown`
      : shown === 1
        ? '1 Hinweis wird angezeigt'
        : `${f(shown)} Hinweise werden angezeigt`;
    return en
      ? `${shownText}; ${f(counts.returned)} of ${total} were included in this result list. ${again}`
      : `${shownText}; ${f(counts.returned)} von ${total} wurden für diese Ergebnisliste übernommen. ${again}`;
  }
  // The two overlapping views have no dedicated total in the provider summary.
  const categoryTotal = counts.lowerBound || kind === 'grammar' || kind === 'punctuation'
    ? undefined : counts.categories[kind];
  const known = categoryTotal !== undefined && categoryTotal >= kindTransported && categoryTotal <= counts.total;
  const head = en
    ? `Check type ${name}: ${f(shown)} of ${f(visible)} available findings are shown.`
    : `Prüfart ${name}: ${f(shown)} von ${f(visible)} verfügbaren Hinweisen werden angezeigt.`;
  const run = known
    ? en
      ? ` The check found ${f(categoryTotal)} findings of this type.`
      : ` Im Prüflauf wurden ${f(categoryTotal)} Hinweise dieser Prüfart gefunden.`
    : '';
  const overall = en
    ? ` In total, ${f(counts.returned)} of ${total} findings were included.`
    : ` Insgesamt wurden ${f(counts.returned)} von ${total} Hinweisen übernommen.`;
  return `${head}${run}${overall} ${again}`;
}
export function createFeatures({
  background,
  languageClient,
  getGeneration,
  getProject,
  getChapter,
  openModal,
  changed,
  refresh,
  toast,
  onGoToFinding,
  onVerifyManualReviewEdit,
}) {
  let reviewRequest = 0;
  let history, onHistory, closeActiveReview;
  function changeHistory(direction, keyboard = false) {
    const project = getProject();
    if (!history || history.project !== project || history.direction !== direction ||
        (keyboard && history.generation !== getGeneration())) return false;
    const reverted = undoReviewCommit(project, history.operation);
    if (!reverted) return false;
    const changeResult = changed('review', undefined, {
      ...(reverted.mode === 'scoped' ? {sceneIds: reverted.sceneIds} : {}),
      inverseRebases: history.rebases,
      historyDirection: direction,
    });
    history = {project, generation:getGeneration(), direction:direction === 'undo' ? 'redo' : 'undo',
      operation:oppositeReviewCommit(history.operation), rebases:changeResult?.commentRebases};
    refresh();
    onHistory?.(reverted, changeResult, direction);
    return true;
  }
  async function review() {
    const owner = getProject();
    if (!owner) return;
    const body = openModal('Deinen Text prüfen', { modeless: true });
    let reviewController, reviewConfiguration, reviewedScope, applying = false, disposed = false;
    const dialog = body.closest('dialog');
    const sessionCurrent = () => !disposed && dialog.open && owner === getProject();
    attachReviewPanel(dialog, {
      onDispose: () => {
        disposed = true;
        window.removeEventListener?.('draftbound-language', refreshMessages);
        ++reviewRequest;
        reviewController?.abort();
        onHistory = closeActiveReview = undefined;
      },
      en: uiLanguage() === 'en',
    });
    closeActiveReview = () => { if (dialog.open) dialog.close(); };
    const toolbar = node('div', 'review-toolbar'),
      description = node(
        'p',
        'helper',
        'Prüfe ein Kapitel oder den ganzen Roman. Rechtschreibung und Formatierung werden lokal geprüft; Satzbau- und Stilhinweise sind regelbasiert und können bei bewusst literarischer Sprache unpassend sein. Inhaltliche Widersprüche werden nicht zuverlässig erkannt.'
      );
    toolbar.append(description);
    const controls = node('div', 'feature-controls'),
      scope = node('select'),
      filter = node('select'),
      run = node('button', 'primary-button', 'Prüfung starten');
    scope.setAttribute('aria-label', 'Prüfumfang');
    for (const [value, label] of [
      ['chapter', 'Aktuelles Kapitel'],
      ['all', 'Ganzer Roman'],
    ]) {
      const o = node('option', '', label);
      o.value = value;
      o.disabled = value === 'chapter' && !getChapter();
      scope.append(o);
    }
    if (!getChapter()) scope.value = 'all';
    filter.setAttribute('aria-label', 'Prüfart');
    for (const [value, label] of [
      ['all', 'Alle Hinweise'],
      ...Object.keys(REVIEW_CATEGORY_NAMES.de).map(key =>
        [key, tr(REVIEW_CATEGORY_NAMES.de[key], REVIEW_CATEGORY_NAMES.en[key])]),
      ['option', findingKindLabel('option', uiLanguage() === 'en')],
      ['hint', findingKindLabel('hint', uiLanguage() === 'en')],
      ['likely', reviewTr((en) => (en ? 'Probable errors' : 'Wahrscheinliche Fehler'))],
      ['certain', reviewTr((en) => (en ? 'Only certain errors' : 'Nur sichere Fehler'))],
    ]) {
      const o = node('option', '', label);
      o.value = value;
      filter.append(o);
    }
    const cancel = node('button', 'quiet-button', 'Prüfung abbrechen');
    cancel.disabled = true;
    cancel.addEventListener('click', () => {
      reviewController?.abort();
      cancel.disabled = true;
      run.disabled = false;
      status.textContent = pendingSceneIds.size
        ? tr('Prüfung abgebrochen. Hinweise aus bearbeiteten Szenen bleiben gesperrt.', 'Review cancelled. Findings from edited scenes stay locked.')
        : tr('Prüfung abgebrochen.', 'Check cancelled.');
    });
    controls.append(scope, filter, run, cancel);
    toolbar.append(controls);
    const status = node('p', 'helper', 'Wähle den Prüfumfang und starte die Prüfung.');
    status.setAttribute('role', 'status');
    const actions = node('div', 'feature-controls review-actions'),
      apply = node('button', 'primary-button', 'Ausgewählte korrigieren'),
      safe = node('button', 'quiet-button', 'Formatkorrekturen auswählen'),
      undo = node('button', 'quiet-button', 'Letzte Korrektur zurücknehmen');
    apply.disabled = safe.disabled = undo.disabled = true;
    actions.append(apply, safe, undo);
    const list = node('div', 'review-list');
    const results = node('div', 'review-results');
    toolbar.append(status, actions);
    results.append(list);
    body.append(toolbar, results);
    let items = [],
      rows = [],
      ignored = new Set(),
      pendingSceneIds = new Set(),
      staleSceneIds = new Set(),
      sourceBlocks = new Map(),
      counts = null;
    // Keep typed replacements, selections and expanded details when previewing another language.
    function refreshMessages() {
      if (sessionCurrent()) for (const row of rows) row.refreshMessage?.();
    }
    window.addEventListener?.('draftbound-language', refreshMessages);
    function syncApplyControls() {
      const usable = rows.filter(
        (row) => !row.check.disabled && !pendingSceneIds.has(row.issue.sceneId) && !staleSceneIds.has(row.issue.sceneId)
      );
      apply.disabled = applying || list.inert || pendingSceneIds.size > 0 || !usable.some((row) => row.check.checked && !row.check.disabled);
      safe.disabled =
        list.inert || pendingSceneIds.size > 0 ||
        !usable.some((row) => !row.manualHint && selectableFormatting(row.issue, row.replacement.value));
    }
    function verificationFor(issue, replacement) {
      if (
        typeof replacement !== 'string' ||
        replacement.length > 10000 ||
        /[\r\n]/u.test(replacement) ||
        replacement === issue?.expected ||
        issue?.canApply === false
      )
        return { ok: false, reason: 'not-applicable' };
      if (!languageClient?.available || typeof languageClient.verifyFinding !== 'function') return { ok: true };
      return languageClient.verifyFinding(findingForVerification(issue), { replacement, authored: true });
    }
    function manualVerificationFor(issue, replacement, intent) {
      const structural = validateManualReviewEdit(issue, { replacement, intent, project: getProject() });
      if (!structural.ok) return structural;
      if (typeof onVerifyManualReviewEdit !== 'function') return { ok: false, reason: 'source-proof-unavailable' };
      const proof = onVerifyManualReviewEdit(issue, { replacement, intent, configuration: reviewConfiguration });
      return proof === true || proof?.ok === true
        ? { ok: true }
        : proof?.ok === false
          ? proof
          : { ok: false, reason: 'source-proof-unavailable' };
    }
    function manualReasonText(reason) {
      if (reason === 'invalid-replacement')
        return tr(
          'Gib eine nicht leere Korrektur ohne Absatzwechsel ein (maximal 10.000 Zeichen).',
          'Enter a non-empty correction without a paragraph break (up to 10,000 characters).'
        );
      if (reason === 'invalid-anchor')
        return tr(
          'Dieser Hinweis deckt keine einzelne, unveränderte Textstelle ab.',
          'This hint does not cover one unchanged text span.'
        );
      if (reason === 'stale-identity' || reason === 'span-text-changed')
        return tr(
          'Der Text an dieser Stelle hat sich geändert. Bitte prüfe die Szene erneut.',
          'The text at this location changed. Review the scene again.'
        );
      if (reason === 'configuration-changed')
        return tr(
          'Die Prüfeinstellungen haben sich geändert. Bitte starte die Prüfung erneut.',
          'The review settings changed. Run the check again.'
        );
      if (reason === 'project-changed' || reason === 'project-incarnation-changed')
        return tr(
          'Das geöffnete Projekt hat sich geändert. Bitte starte die Prüfung erneut.',
          'The open project changed. Run the check again.'
        );
      return tr(
        'Manuelle Korrektur derzeit nicht möglich. Bitte starte die Prüfung erneut.',
        'Manual correction is unavailable. Run the check again.'
      );
    }
    function applyReasonText(issue, replacement, reason) {
      if (issue?.canApply !== true)
        return tr(
          'Dieser Hinweis ist nicht zum Anwenden freigegeben.',
          'This finding is not enabled for applying a correction.'
        );
      const entry = (issue.replacements ?? []).find(
        (value) => (typeof value === 'string' ? value : value?.value) === replacement
      );
      if (entry?.editSafety === 'suggest-only')
        return tr(
          'Dieser Vorschlag ist nur ein Hinweis und kann nicht übernommen werden. Eine abweichende eigene Korrektur wird erneut geprüft.',
          'This suggestion is advisory and cannot be applied. A different custom correction will be checked again.'
        );
      if (reason === 'span-text-changed' || reason === 'stale-identity' || reason === 'stale-incarnation')
        return tr(
          'Der Text an dieser Stelle hat sich geändert. Bitte prüfe die Szene erneut.',
          'The text at this location changed. Review the scene again.'
        );
      if (reason === 'configuration-changed' || reason === 'provider-changed' || reason === 'rule-version-changed')
        return tr(
          'Die Prüfeinstellungen haben sich geändert. Bitte starte die Prüfung erneut.',
          'The review settings changed. Run the check again.'
        );
      return tr(
        'Diese Korrektur ist nicht anwendbar. Prüfe den Text und die Auswahl erneut.',
        'This correction cannot be applied. Review the text and selection again.'
      );
    }
    async function reviewEditedScenes(sceneIds) {
      const targets = [...new Set(sceneIds)].filter((id) => typeof id === 'string' && id.length > 0);
      if (!targets.length) return;
      pendingSceneIds = new Set(targets);
      draw();
      if (!languageClient?.available || typeof languageClient.review !== 'function') {
        pendingSceneIds.clear();
        status.textContent = tr(
          'Die bearbeitete Szene kann gerade nicht erneut geprüft werden. Ihre übrigen Hinweise bleiben bis zur nächsten Prüfung gesperrt.',
          'The edited scene cannot be rechecked right now. Its remaining findings stay locked until the next review.'
        );
        draw();
        return;
      }
      reviewController?.abort();
      const controller = (reviewController = new AbortController()),
        serial = ++reviewRequest,
        project = getProject(),
        generation = getGeneration();
      run.disabled = true;
      cancel.disabled = false;
      status.textContent = tr(
        `Prüfe ${targets.length} bearbeitete Szene${targets.length === 1 ? '' : 'n'} erneut …`,
        `Rechecking ${targets.length} edited scene${targets.length === 1 ? '' : 's'} …`
      );
      try {
        const result = await languageClient.review({ sceneIds: targets, signal: controller.signal });
        if (serial !== reviewRequest || !run.isConnected) return;
        if (controller.signal.aborted) {
          status.textContent = tr(
            'Prüfung abgebrochen. Hinweise aus bearbeiteten Szenen bleiben gesperrt.',
            'Review cancelled. Findings from edited scenes stay locked.'
          );
          return;
        }
        if (project !== getProject() || generation !== getGeneration())
          throw Error(
            tr(
              'Der Text wurde während der Prüfung geändert. Starte die Prüfung erneut.',
              'The text changed during review. Run the review again.'
            )
          );
        if (!result?.chapters || (result.summary?.skippedScenes ?? 0) > 0)
          throw Error(
            tr(
              'Eine bearbeitete Szene änderte sich während der Prüfung. Bitte prüfe sie erneut.',
              'An edited scene changed during review. Check it again.'
            )
          );
        items = orderReviewItems(mergeReviewedScenes(items, targets, result), project.chapters);
        reviewConfiguration = languageClient.configurationSnapshot?.() ?? null;
        for (const id of targets) staleSceneIds.delete(id);
        counts = null;
        status.textContent = tr(
          `${targets.length} bearbeitete Szene${targets.length === 1 ? '' : 'n'} erneut geprüft; die übrigen Ergebnisse bleiben erhalten.`,
          `Rechecked ${targets.length} edited scene${targets.length === 1 ? '' : 's'}; findings in other scenes were preserved.`
        );
      } catch (error) {
        if (serial !== reviewRequest) return;
        status.textContent = controller.signal.aborted
          ? tr(
              'Prüfung abgebrochen. Hinweise aus bearbeiteten Szenen bleiben gesperrt.',
              'Review cancelled. Findings from edited scenes stay locked.'
            )
          : error.message;
      } finally {
        if (serial === reviewRequest) {
          for (const id of targets) pendingSceneIds.delete(id);
          if (run.isConnected) run.disabled = false;
          cancel.disabled = true;
          draw();
        }
      }
    }
    function draw() {
      if (!sessionCurrent()) return;
      list.replaceChildren();
      rows = [];
      const visible = items.filter((i) => !ignored.has(i.id) && reviewFilterMatches(i, filter.value));
      for (const issue of visible.slice(0, REVIEW_CARD_LIMIT)) {
        const c = getProject().chapters.find((c) => c.id === issue.chapterId);
        if (!c) continue;
        const card = node('article', 'review-item'),
          heading = node('div', 'review-item-heading'),
          check = node('input');
        const locked = pendingSceneIds.has(issue.sceneId) || staleSceneIds.has(issue.sceneId);
        const manualHint = issue.kind === 'hint' && issue.canApply === false;
        let manualIntent = false;
        check.type = 'checkbox';
        check.disabled = locked;
        check.setAttribute(
          'aria-label',
          manualHint
            ? tr(`Manuelle Korrektur auswählen: ${issue.expected}`, `Select a manual correction: ${issue.expected}`)
            : tr(`Korrektur auswählen: ${issue.expected}`, `Select a correction: ${issue.expected}`)
        );
        heading.append(
          check,
          node('strong', '', findingLabel(issue, uiLanguage() === 'en') ??
            (issue.category === 'PUNCTUATION' ? tr('Zeichensetzung', 'Punctuation') : labels[issue.kind] || 'Hinweis')),
          node('small', '', `${c.title} · Absatz ${issue.blockIndex + 1}`)
        );
        const metadata = getRuleMetadata(issue.ruleId);
        const message = node('p');
        let explanation;
        const refreshMessage = () => {
          const localized = orthosMessage(issue);
          message.textContent = localized || (uiLanguage() === 'en' && metadata
            ? translatedRuleTitle(metadata)
            : issue.message || issue.title || issue.rule);
          if (explanation) explanation.textContent = localized || translatedRuleExplanation(metadata) || issue.message;
        };
        card.append(heading, message);
        if (issue.alternatives?.length)
          card.append(
            node(
              'p',
              'helper advisory-alternatives',
              `${tr('Mögliche Wortalternativen (unverbindlich):', 'Possible word alternatives (advisory):')} ${issue.alternatives.join(', ')}`
            )
          );
        if (issue.category) {
          const why = node('details'),
            summary = node('summary', '', tr('Warum?', 'Why?'));
          explanation = node('p', 'helper');
          why.append(
            summary,
            explanation,
            node(
              'p',
              'helper',
              tr(
                'Prüfe den Vorschlag im Satzkontext, bevor du ihn übernimmst. Bewusste literarische Schreibweisen können abweichen.',
                'Review the suggestion in its sentence context before applying it. Intentional literary usage may differ.'
              )
            )
          );
          if (metadata?.reference) {
            const link = node('a', '', tr('Regelreferenz', 'Rule reference'));
            link.href = metadata.reference;
            link.target = '_blank';
            link.rel = 'noopener';
            why.append(link);
          }
          card.append(why);
        }
        const block = c.blocks[issue.blockIndex]?.runs.map((r) => r.text).join('') || '';
        const excerpt = node('p', 'review-excerpt');
        excerpt.append(
          document.createTextNode(block.slice(Math.max(0, issue.start - 55), issue.start)),
          node('mark', '', issue.expected || '∅'),
          document.createTextNode(block.slice(issue.end, issue.end + 70))
        );
        card.append(excerpt);
        const row = node('div', 'feature-controls'),
          replacement = node('input');
        function canChangeException() {
          if (!sessionCurrent() || list.inert || applying || locked) return false;
          if (sourceBlocks.get(issue.chapterId) === c.blocks && owner.chapters.includes(c)) return true;
          toast(tr('Der Text wurde geändert. Bitte erneut prüfen.', 'The text changed. Run the review again.'));
          return false;
        }
        replacement.type = 'text';
        replacement.maxLength = MAX_MANUAL_REVIEW_REPLACEMENT_LENGTH;
        replacement.disabled = locked || (issue.canApply === false && !manualHint);
        replacement.setAttribute(
          'aria-label',
          manualHint
            ? tr(`Manuelle Korrektur für ${issue.expected}`, `Manual correction for ${issue.expected}`)
            : tr(`Korrektur für ${issue.expected}`, `Correction for ${issue.expected}`)
        );
        replacement.placeholder = manualHint
          ? tr('Manuelle Korrektur', 'Manual correction')
          : tr('Eigene Korrektur', 'Custom correction');
        let proposed = issue.replacement;
        if (proposed === undefined && issue.suggestions?.length) proposed = issue.suggestions[0];
        replacement.value = proposed ?? '';
        const applicability = node('small', 'helper review-apply-note');
        function updateChoice({ select = false, userAction = false } = {}) {
          if (locked) {
            check.checked = false;
            check.disabled = true;
            manualIntent = false;
            replacement.disabled = true;
            applicability.textContent = tr(
              'Diese Szene wird erneut geprüft; ihre bisherigen Hinweise sind vorübergehend gesperrt.',
              'This scene is being rechecked; its current findings are temporarily locked.'
            );
            return;
          }
          if (manualHint) {
            replacement.disabled = false;
            if (!manualIntent) {
              check.disabled = false;
              if (userAction && replacement.value) {
                const verdict = manualVerificationFor(issue, replacement.value, MANUAL_REVIEW_EDIT_INTENT);
                check.checked = verdict.ok;
                manualIntent = verdict.ok;
                applicability.textContent = verdict.ok
                  ? tr(
                      'Manuelle Korrektur ausgewählt. Die Einstufung bleibt Hinweis; diese Änderung wird nie automatisch angewendet.',
                      'Manual correction selected. The finding stays a hint; this edit is never applied automatically.'
                    )
                  : manualReasonText(verdict.reason);
                return;
              }
              check.checked = false;
              applicability.textContent = tr(
                'Manuelle Korrektur: Text bearbeiten oder ausdrücklich auswählen. Die Einstufung bleibt Hinweis; automatische Auswahl ist ausgeschlossen.',
                'Manual correction: edit the text or select it explicitly. The finding stays a hint; automatic selection is disabled.'
              );
              return;
            }
            const verdict = manualVerificationFor(issue, replacement.value, MANUAL_REVIEW_EDIT_INTENT);
            check.disabled = !verdict.ok;
            if (select || userAction) {
              check.checked = verdict.ok;
              manualIntent = verdict.ok;
            } else if (!verdict.ok) {
              check.checked = false;
              manualIntent = false;
            }
            applicability.textContent = verdict.ok
              ? tr(
                  'Manuelle Korrektur ausgewählt. Die Einstufung bleibt Hinweis; diese Änderung wird nie automatisch angewendet.',
                  'Manual correction selected. The finding stays a hint; this edit is never applied automatically.'
                )
              : manualReasonText(verdict.reason);
            return;
          }
          if (issue.canApply === false) {
            check.checked = false;
            check.disabled = true;
            applicability.textContent = applyReasonText(issue, replacement.value, 'not-applicable');
            return;
          }
          const value = replacement.value,
            verdict = verificationFor(issue, value);
          check.disabled = !verdict.ok;
          if (select || userAction) check.checked = verdict.ok;
          else if (!verdict.ok) check.checked = false;
          applicability.textContent = verdict.ok ? '' : applyReasonText(issue, value, verdict.reason);
        }
        updateChoice();
        replacement.addEventListener('input', () => {
          updateChoice({ userAction: true });
          syncApplyControls();
        });
        if (issue.suggestions?.length) {
          const suggestions = node('select');
          suggestions.disabled = locked || (issue.canApply === false && !manualHint);
          suggestions.setAttribute('aria-label', `Vorschläge für ${issue.expected}`);
          suggestions.append(node('option', '', 'Vorschlag wählen …'));
          for (const text of issue.suggestions) {
            const o = node('option', '', text);
            o.value = text;
            suggestions.append(o);
          }
          suggestions.addEventListener('change', () => {
            if (!suggestions.selectedIndex) return;
            replacement.value = suggestions.value;
            updateChoice({ select: true, userAction: true });
            syncApplyControls();
          });
          row.append(suggestions);
        }
        const ignoreScope = node('select');
        ignoreScope.setAttribute('aria-label', 'Gültigkeit der Ausnahme');
        for (const [value, label] of [
          ['once', 'Einmal ignorieren'],
          ['scene', 'In dieser Szene ignorieren'],
          ['project', 'In diesem Projekt ignorieren'],
          ['rule', 'Regel deaktivieren'],
        ]) {
          const option = node('option', '', label);
          option.value = value;
          ignoreScope.append(option);
        }
        const skip = node('button', 'quiet-button', 'Ignorieren');
        skip.addEventListener('click', () => {
          if (!canChangeException()) return;
          const current = getProject();
          if (ignoreScope.value === 'rule' && (current.languageSettings?.disabledRules?.length ?? 0) >= 2000) {
            toast(tr('Die Grenze für Regelausnahmen ist erreicht.', 'The rule exception limit was reached.'));
            return;
          }
          if (
            ['scene', 'project'].includes(ignoreScope.value) &&
            (issue.expected.length > 500 || (current.languageSettings?.ignoredIssues?.length ?? 0) >= 10000)
          ) {
            toast(
              tr(
                'Diese Ausnahme ist zu groß oder die Ausnahmeliste ist voll.',
                'This exception is too large or the exception list is full.'
              )
            );
            return;
          }
          ignored.add(issue.id);
          if (issue.ruleId && ignoreScope.value !== 'once') {
            const project = getProject();
            project.languageSettings ??= {};
            project.languageSettings.disabledRules ??= [];
            project.languageSettings.ignoredIssues ??= [];
            if (ignoreScope.value === 'rule') {
              if (!project.languageSettings.disabledRules.includes(issue.ruleId))
                project.languageSettings.disabledRules.push(issue.ruleId);
              for (const item of items) if (item.ruleId === issue.ruleId) ignored.add(item.id);
            } else {
              project.languageSettings.ignoredIssues.push({
                ruleId: issue.ruleId,
                scope: ignoreScope.value,
                expected: issue.expected,
                ...(ignoreScope.value === 'scene' ? { sceneId: issue.sceneId } : {}),
              });
              for (const item of items)
                if (
                  item.ruleId === issue.ruleId &&
                  item.expected === issue.expected &&
                  (ignoreScope.value === 'project' || item.sceneId === issue.sceneId)
                )
                  ignored.add(item.id);
            }
            changed();
            void runReview(reviewedScope);
            return;
          }
          draw();
        });
        if (
          issue.category === 'SPELLING' &&
          issue.expected.length <= 100 &&
          getProject().personalWords.length < 20000 &&
          SPELLING_WORD.test(issue.expected)
        ) {
          const lookupWord = stripWordFormatCharacters(issue.expected).normalize('NFC');
          const add = node('button', 'quiet-button', tr('Zum Projektwörterbuch', 'Add to project dictionary'));
          add.onclick = () => {
            if (!canChangeException()) return;
            if (!owner.personalWords.includes(lookupWord)) {
              owner.personalWords.push(lookupWord);
              changed();
            }
            void runReview(reviewedScope);
          };
          row.append(add);
          if (languageClient?.available) {
            const personal = node(
              'button',
              'quiet-button',
              tr('Zum persönlichen Wörterbuch', 'Add to personal dictionary')
            );
            personal.onclick = async () => {
              if (!canChangeException()) return;
              const serial = reviewRequest;
              list.inert = true;
              personal.disabled = true;
              syncApplyControls();
              try {
                await languageClient.addPersonalWord(lookupWord);
                if (!sessionCurrent() || serial !== reviewRequest) return;
                refresh();
                await runReview(reviewedScope);
              } catch (error) {
                if (!sessionCurrent() || serial !== reviewRequest) return;
                toast(error.message);
                list.inert = false;
                personal.disabled = false;
                syncApplyControls();
              }
            };
            row.append(personal);
          }
        }
        row.append(ignoreScope);
        if (typeof onGoToFinding === 'function') {
          const goTo = node('button', 'quiet-button', tr('Zur Textstelle', 'Go to text'));
          goTo.addEventListener('click', () => onGoToFinding(issue));
          row.append(goTo);
        }
        row.append(replacement, skip);
        card.append(row);
        card.append(applicability);
        refreshMessage();
        list.append(card);
        rows.push({
          issue,
          refreshMessage,
          check,
          replacement,
          defaultReplacement: proposed ?? '',
          locked,
          manualHint,
          get manualIntent() {
            return manualIntent;
          },
          setManualIntent(value) {
            manualIntent = value;
          },
          updateChoice,
        });
        check.addEventListener('change', () => {
          if (manualHint) {
            manualIntent = check.checked;
            updateChoice();
          }
          syncApplyControls();
        });
      }
      // W6-Stressfix F4: Fußzeile aus dem Zähler des Prüflaufs, nicht aus der Zahl der Karten.
      const note =
        counts &&
        reviewTr((en) =>
          reviewListNote({
            counts,
            visible: visible.length,
            kind: filter.value,
            kindTransported: items.filter((i) => reviewFilterMatches(i, filter.value)).length,
            cardLimit: REVIEW_CARD_LIMIT,
            en,
          })
        );
      if (note) list.append(node('p', 'helper', note));
      if (!visible.length && counts && filter.value === 'likely') {
        const otherItems = items.filter((item) => !reviewFilterMatches(item, 'likely')),
          otherCounts = { spelling: 0, formatting: 0, grammar: 0, style: 0, option: 0, hint: 0 };
        for (const item of otherItems) if (Object.hasOwn(otherCounts, item.kind)) otherCounts[item.kind]++;
        const availableCount = counts.probableErrors ?? 0,
          omitted =
            counts.truncated && availableCount > 0
              ? tr(
                  ` Im Prüflauf wurden insgesamt ${availableCount} wahrscheinliche Fehler gezählt; die Ergebnisliste ist gekürzt.`,
                  ` The run counted ${availableCount} probable errors overall; the result list is truncated.`
                )
              : '';
        list.append(
          node(
            'p',
            'helper',
            tr(
              `Wahrscheinliche Fehler in der übernommenen Liste: 0. Andere Befunde: ${otherItems.length} (Rechtschreibung ${otherCounts.spelling}, Formatierung ${otherCounts.formatting}, Satzbau ${otherCounts.grammar}, Stil ${otherCounts.style}, Optionen ${otherCounts.option}, Hinweise ${otherCounts.hint}).${omitted}`,
              `Probable errors in the included list: 0. Other findings: ${otherItems.length} (spelling ${otherCounts.spelling}, formatting ${otherCounts.formatting}, grammar ${otherCounts.grammar}, style ${otherCounts.style}, options ${otherCounts.option}, hints ${otherCounts.hint}).${omitted}`
            )
          )
        );
      } else if (!visible.length && items.length) {
        list.append(node('p', 'helper', 'In dieser Auswahl gibt es keine weiteren Hinweise.'));
      }
      syncApplyControls();
    }
    filter.addEventListener('change', draw);
    safe.addEventListener('click', () => {
      for (const r of rows) {
        r.check.checked = !r.check.disabled && !r.manualHint && selectableFormatting(r.issue, r.replacement.value);
        if (r.manualHint) {
          r.setManualIntent(false);
          r.updateChoice();
        }
      }
      syncApplyControls();
    });
    // Provider identities are bound to a specific run. Carry only the author's UI choices across configurations.
    function choiceKey(issue) {
      return JSON.stringify([issue.chapterId, issue.sceneId, issue.ruleId ?? issue.rule, issue.kind,
        issue.blockIndex, issue.start, issue.end, issue.startOffset, issue.endOffset, issue.expected, issue.sourceExpected]);
    }
    function uniqueChoices(findings) {
      const unique = new Map();
      for (const finding of findings) {
        const key = choiceKey(finding);
        unique.set(key, unique.has(key) ? null : finding);
      }
      return unique;
    }
    function captureChoices() {
      const previous = uniqueChoices(items);
      const choices = new Map();
      const save = (issue, choice) => {
        const key = choiceKey(issue);
        if (previous.get(key) === issue) choices.set(key, { ...choice, blocks: sourceBlocks.get(issue.chapterId) });
      };
      for (const issue of items) if (ignored.has(issue.id)) save(issue, { ignored: true });
      for (const row of rows) {
        if (row.check.checked || row.replacement.value !== row.defaultReplacement)
          save(row.issue, { checked: row.check.checked, replacement: row.replacement.value, manualIntent: row.manualIntent });
      }
      return choices;
    }
    run.addEventListener('click', () => { void runReview(); });
    async function runReview(refreshScope) {
      if (!sessionCurrent() || applying) return;
      reviewController?.abort();
      const controller = (reviewController = new AbortController());
      cancel.disabled = false;
      const serial = ++reviewRequest;
      pendingSceneIds.clear();
      reviewConfiguration = null;
      run.disabled = true;
      status.textContent = 'Dein Text wird auf deinem Computer geprüft …';
      const choices = refreshScope ? captureChoices() : null;
      const scrollTop = body.scrollTop;
      if (!refreshScope) {
        list.replaceChildren();
        items = [];
        rows = [];
      }
      list.inert = true;
      list.setAttribute('aria-busy', 'true');
      counts = null;
      apply.disabled = safe.disabled = true;
      const project = getProject(),
        snapshot = getGeneration();
      try {
        const chapterId = refreshScope ? refreshScope.chapterId : scope.value === 'chapter' ? getChapter()?.id : undefined;
        if (chapterId && !project.chapters.some(chapter => chapter.id === chapterId))
          throw Error(tr('Das geprüfte Kapitel ist nicht mehr vorhanden.', 'The reviewed chapter no longer exists.'));
        let result;
        if (languageClient?.available)
          result = await languageClient.review({
            chapterId,
            signal: controller.signal,
            onProgress: (value) => {
              if (serial === reviewRequest && !controller.signal.aborted && sessionCurrent())
                status.textContent = tr(
                  `${value.done}/${value.total} Szenen · ${value.issues} Hinweise · ${value.chapterTitle} / ${value.sceneTitle}`,
                  `${value.done}/${value.total} scenes · ${value.issues} findings · ${value.chapterTitle} / ${value.sceneTitle}`
                );
            },
          });
        else {
          const response = await fetch('/api/review', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: reviewController.signal,
            body: await background.run('serialize-project', { project, ...(chapterId ? { chapterId } : {}) }),
          });
          result = await background.run('parse', await response.text());
          if (!response.ok) throw new Error(result.error || 'Prüfung fehlgeschlagen.');
        }
        if (serial !== reviewRequest || controller.signal.aborted || disposed || !dialog.open) return;
        if ((!languageClient?.available && snapshot !== getGeneration()) || project !== getProject())
          throw new Error('Der Text wurde während der Prüfung geändert. Starte die Prüfung erneut.');
        reviewConfiguration = languageClient?.configurationSnapshot?.() ?? null;
        // W6-Stressfix F4: Zähler desselben Laufs wie items.
        items = result.chapters.flatMap((c) => c.issues);
        counts = normalizeReviewCounts(result, items.length);
        pendingSceneIds.clear();
        staleSceneIds.clear();
        const reviewGrammar = result.diagnostics?.grammar ?? grammarStatusOf(result.providerStatus),
          reviewWarning = withoutGrammarUnavailableText(
            result.diagnostics?.warning,
            uiLanguage() === 'en' ? 'en' : 'de'
          );
        ignored = new Set();
        sourceBlocks = new Map(project.chapters.map((c) => [c.id, c.blocks]));
        reviewedScope = { chapterId };
        const retained = new Map();
        if (choices) {
          for (const [key, issue] of uniqueChoices(items)) {
            const choice = choices.get(key);
            if (!issue || !choice || choice.blocks !== sourceBlocks.get(issue.chapterId)) continue;
            if (choice.ignored) ignored.add(issue.id);
            else retained.set(issue, choice);
          }
        }
        status.textContent =
          reviewTr((en) => reviewStatusLine(counts, reviewGrammar, en)) +
          (counts.truncated
            ? tr(
                ' Die Ergebnisliste wurde begrenzt. Nach dem Korrigieren erneut prüfen.',
                ' The list was bounded. Check again after correcting.'
              )
            : '') +
          (reviewWarning ? ` ${reviewWarning}` : '') +
          (reviewCount(result.providerStatus?.skippedLongWords) > 0
            ? ' ' + reviewTr((en) => reviewLongWordNote(undefined, en))
            : '') +
          (result.summary?.skippedScenes
            ? tr(
                ' Während der Prüfung geänderte Szenen wurden ausgelassen.',
                ' Scenes edited during checking were skipped.'
              )
            : '');
        list.inert = false;
        draw();
        for (const row of rows) {
          const choice = retained.get(row.issue);
          if (!choice) continue;
          row.replacement.value = choice.replacement;
          row.setManualIntent(choice.manualIntent && row.manualHint);
          row.check.checked = choice.checked;
          row.updateChoice();
        }
        if (refreshScope) body.scrollTop = scrollTop;
      } catch (e) {
        if (serial === reviewRequest)
          status.textContent = controller.signal.aborted ? tr('Prüfung abgebrochen.', 'Check cancelled.') : e.message;
      } finally {
        if (serial === reviewRequest && sessionCurrent()) {
          if (run.isConnected) run.disabled = false;
          cancel.disabled = true;
          list.setAttribute('aria-busy', 'false');
          if (list.inert && refreshScope)
            status.textContent += tr(' Starte die Prüfung erneut, um die Hinweise zu aktualisieren.', ' Run the review again to refresh these findings.');
          syncApplyControls();
        }
      }
    }
    apply.addEventListener('click', async () => {
      if (!sessionCurrent() || applying || list.inert || pendingSceneIds.size) return;
      const checked = rows.filter((row) => row.check.checked),
        selected = [],
        rejected = [];
      for (const row of checked) {
        const verdict = staleSceneIds.has(row.issue.sceneId)
          ? { ok: false, reason: 'span-text-changed' }
          : row.manualHint
            ? row.manualIntent
              ? manualVerificationFor(row.issue, row.replacement.value, MANUAL_REVIEW_EDIT_INTENT)
              : { ok: false, reason: 'manual-intent-required' }
            : verificationFor(row.issue, row.replacement.value);
        if (verdict.ok) selected.push({ issue: row.issue, replacement: row.replacement.value, manualHint: row.manualHint });
        else rejected.push({ row, verdict });
      }
      if (rejected.length) {
        const first = rejected[0];
        toast(
          selected.length
            ? tr(
                'Einige Korrekturen sind nicht mehr gültig und wurden ausgelassen.',
                'Some corrections are no longer valid and were skipped.'
              )
            : first.row.manualHint
              ? manualReasonText(first.verdict.reason)
              : applyReasonText(first.row.issue, first.row.replacement.value, first.verdict.reason)
        );
      }
      if (!selected.length) return;
      const project = getProject();
      const ids = new Set(selected.map((r) => r.issue.chapterId));
      if ([...ids].some((id) => sourceBlocks.get(id) !== project.chapters.find((c) => c.id === id)?.blocks))
        return toast('Der Text wurde geändert. Bitte erneut prüfen, bevor du Korrekturen übernimmst.');
      const snapshot = getGeneration();
      const serial = reviewRequest;
      applying = true;
      apply.disabled = true;
      try {
        const candidate = await background.run('review-apply', {
          project,
          selected: selected.map(({ issue, replacement }) => ({ issue, replacement })),
        });
        if (!sessionCurrent() || serial !== reviewRequest) return;
        if (project !== getProject() || snapshot !== getGeneration() ||
          selected.some(row => !(row.manualHint
            ? manualVerificationFor(row.issue, row.replacement, MANUAL_REVIEW_EDIT_INTENT)
            : verificationFor(row.issue, row.replacement)).ok))
          throw Error('Der Text wurde geändert. Bitte erneut prüfen, bevor du Korrekturen übernimmst.');
        if (!candidate.count) return toast('Keine passende Korrektur angewendet. Bitte erneut prüfen.');
        const canTargetScenes = !!languageClient?.available && typeof languageClient.review === 'function',
          committed = commitReviewCandidate(project, candidate, { allowScoped: canTargetScenes }),
          { appliedFindings, sceneIds: changedSceneIds } = committed;
        for (const id of committed.chapterIds) {
          const chapter = project.chapters.find((entry) => entry.id === id);
          if (chapter) sourceBlocks.set(id, chapter.blocks);
        }
        const changeResult = changed('review', undefined, {
          ...(committed.mode === 'scoped' ? { sceneIds: changedSceneIds } : {}),
          historyEdits: candidate.historyEdits,
        });
        history = {project, generation:getGeneration(), direction:'undo', operation:committed.undo, rebases:changeResult?.commentRebases};
        undo.disabled = false;
        refresh();
        counts = null;
        if (committed.mode !== 'scoped' || !confirmsReviewSceneScope(changeResult, changedSceneIds)) {
          items = [];
          staleSceneIds.clear();
          pendingSceneIds.clear();
          draw();
          status.textContent = tr(
            `${candidate.count} Korrektur${candidate.count === 1 ? '' : 'en'} übernommen. Bitte starte die Prüfung erneut.`,
            `Applied ${candidate.count} correction${candidate.count === 1 ? '' : 's'}. Run the review again.`
          );
          return;
        }
        items = removeAppliedFindings(items, appliedFindings);
        for (const id of changedSceneIds) staleSceneIds.add(id);
        draw();
        status.textContent = tr(
          `${candidate.count} Korrektur${candidate.count === 1 ? '' : 'en'} übernommen. Prüfe nur die bearbeiteten Szenen erneut.`,
          `Applied ${candidate.count} correction${candidate.count === 1 ? '' : 's'}. Rechecking only the edited scenes.`
        );
        await reviewEditedScenes(changedSceneIds);
      } catch (e) {
        toast(e.message);
      } finally {
        applying = false;
        syncApplyControls();
      }
    });
    undo.disabled = !history || history.direction !== 'undo' || history.project !== getProject();
    undo.addEventListener('click', () => {
      if (!changeHistory('undo')) toast('Der Text wurde seit der Korrektur geändert. Rücknahme ist deshalb nicht mehr möglich.');
    });
    onHistory = (reverted, changeResult, direction) => {
      if (!undo.isConnected || !dialog.open) return;
      const project = getProject();
      const revertedSceneIds = reverted.sceneIds;
      reviewController?.abort();
      ++reviewRequest;
      pendingSceneIds.clear();
      for (const id of reverted.chapterIds) {
        const chapter = project.chapters.find((entry) => entry.id === id);
        if (chapter) sourceBlocks.set(id, chapter.blocks);
      }
      undo.disabled = direction === 'undo';
      if (direction === 'redo') {
        items = [];
        counts = null;
        draw();
        status.textContent = tr('Korrektur wiederholt. Bitte starte die Prüfung erneut.', 'Correction redone. Run the review again.');
        return;
      }
      counts = null;
      if (reverted.mode !== 'scoped' || !confirmsReviewSceneScope(changeResult, revertedSceneIds)) {
        items = [];
        staleSceneIds.clear();
        draw();
        status.textContent = tr(
          'Korrektur zurückgenommen. Bitte starte die Prüfung erneut.',
          'Correction undone. Run the review again.'
        );
        return;
      }
      for (const id of revertedSceneIds) staleSceneIds.add(id);
      status.textContent = tr(
        'Korrektur zurückgenommen. Prüfe nur die wiederhergestellten Szenen erneut.',
        'Correction undone. Rechecking only the restored scenes.'
      );
      void reviewEditedScenes(revertedSceneIds);
    };
  }
  function importFile() {
    const body = openModal(tr('Dokument in Draftbound übernehmen', 'Import document into Draftbound'));
    mountImportDialog({
      body,
      dialog: document.querySelector('#modal'),
      background,
      getProject,
      getGeneration,
      changed,
      refresh,
      toast,
      english: uiLanguage() === 'en',
    });
  }
  return { review, importFile, changeHistory, clearHistory() { closeActiveReview?.(); history = onHistory = undefined; } };
}
