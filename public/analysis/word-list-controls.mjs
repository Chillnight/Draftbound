import { WORD_CLASS_IDS } from '../../language-engine/analysis/word-class.mjs';
import { analysisText } from './analysis-i18n.mjs';
import { element, labelled } from './dom-helpers.mjs';
import { germanManuscript, visibilityFilters, visibilityOf } from './word-visibility.mjs';
import { DEFAULT_WINDOW_WORDS } from './words-vm.mjs';

/** The texts of the options of the word class filter, in the order of the list: all words first, then the classes of `word-class.mjs`. */
export const WORD_CLASS_TEXT_KEYS = Object.freeze([
  'words.pos.all',
  'words.pos.noun',
  'words.pos.verb',
  'words.pos.adjective',
  'words.pos.adverb',
  'words.pos.function',
  'words.pos.unclear',
]);
const SCOPE_KINDS = Object.freeze(['project', 'chapter', 'scene']);

/** The toolbar. Every control reports a patch; the host decides what to ask. */
export function buildControls(doc, kind, language, model, actions, manuscriptLanguage) {
  const form = element(doc, 'form', { className: 'analysis-toolbar', attrs: { role: 'search' } });
  form.addEventListener('submit', (event) => event.preventDefault());
  const scope = select(
    doc,
    SCOPE_KINDS.map((value) => [value, analysisText(`scope.${value}`, language)]),
    (value) => actions.configure({ scope: { kind: value } })
  );
  const dialog = select(
    doc,
    [
      ['all', analysisText('words.dialogAll', language)],
      ['speech', analysisText('words.dialogSpeech', language)],
      ['narration', analysisText('words.dialogNarration', language)],
    ],
    (value) => actions.configure({ filters: { dialog: value } })
  );
  const windowSelect = select(
    doc,
    [
      ['500', '500'],
      ['1000', '1.000'],
      ['2000', '2.000'],
    ],
    (value) => actions.configure({ windowWords: Number(value) })
  );
  const parts = [
    labelled(doc, 'analysis-scope-' + kind, analysisText('words.scope', language), scope),
    labelled(doc, 'analysis-dialog-' + kind, analysisText('words.dialog', language), dialog),
  ];
  let reflect;
  let sortLabel;
  let timer;
  if (kind === 'words') {
    const modes = germanManuscript(manuscriptLanguage) ? ['narrow', 'all', 'broad'] : ['all', 'broad'];
    const visibility = select(doc, modes.map((mode) => [mode, analysisText(`work.${mode}`, language)]),
      (mode) => actions.configure({ filters: visibilityFilters(mode) }));
    const excludeProject = checkbox(doc, analysisText('words.excludeProjectWords', language), (checked) =>
      actions.configure({ filters: { excludeProjectWords: checked } })
    );
    const manuscript = checkbox(doc, analysisText('words.manuscriptOnly', language), (checked) =>
      actions.configure({ filters: { manuscriptOnly: checked } })
    );
    const minLength = numberInput(doc, 1, 1, 100, (value) => actions.configure({ filters: { minLength: value } }));
    const search = doc.createElement('input');
    search.type = 'search';
    search.maxLength = 100;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => actions.configure({ query: search.value.trim() }), 250);
    });
    const sort = select(
      doc,
      [
        ['count:desc', analysisText('words.sortCount', language)],
        ['key:asc', analysisText('words.sortKey', language)],
      ],
      (value) => {
        const [by, dir] = value.split(':');
        actions.configure({ sort: { by, dir: by === 'key' ? 'asc' : dir } });
      }
    );
    const posSelect = select(
      doc,
      ['', ...WORD_CLASS_IDS].map((id, i) => [id, analysisText(WORD_CLASS_TEXT_KEYS[i], language)]),
      (value) => actions.configure({ filters: { pos: value ? [value] : [] } })
    );
    // The filter "Sprecher" (package M3-4): offered only while the distribution of the dialogue section has figures to offer.
    const speakerSelect = select(doc, [['', analysisText('words.speaker.all', language)]], (value) =>
      actions.configure({ filters: { speaker: value ? { worldId: value } : null } })
    );
    const speakerLabel = labelled(doc, 'analysis-speaker', analysisText('words.speaker', language), speakerSelect);
    const speakerHelp = element(doc, 'p', { className: 'analysis-muted analysis-word-help' });
    const renderSpeakers = (state) => {
      const choices = model.speakerChoices?.() ?? null;
      speakerLabel.hidden = !choices?.length;
      speakerHelp.hidden = !speakerLabel.hidden;
      if (speakerLabel.hidden) {
        speakerHelp.textContent = analysisText(choices === null ? 'words.speaker.help' : 'words.speaker.empty', language);
        return;
      }
      const wanted = [
        ['', analysisText('words.speaker.all', language)],
        ...choices.map((choice) => [choice.worldId, choice.title]),
      ];
      if (
        speakerSelect.options.length !== wanted.length ||
        [...speakerSelect.options].some((option, i) => option.value !== wanted[i][0] || option.textContent !== wanted[i][1])
      ) {
        speakerSelect.replaceChildren(
          ...wanted.map(([value, label]) => element(doc, 'option', { text: label, attrs: { value } }))
        );
      }
      speakerSelect.value = state.filters.speaker?.worldId ?? '';
    };
    sortLabel = labelled(doc, 'analysis-sort', analysisText('words.sort', language), sort);
    const advanced = element(doc, 'details', { className: 'analysis-word-advanced' }, [
      element(doc, 'summary', { text: analysisText('work.filters', language) }),
      element(doc, 'div', { className: 'analysis-toolbar' }, [
        parts.pop(), excludeProject, manuscript,
        labelled(doc, 'analysis-minlength', analysisText('words.minLength', language), minLength),
        labelled(doc, 'analysis-window', analysisText('words.window', language), windowSelect),
        labelled(doc, 'analysis-pos', analysisText('words.pos', language), posSelect), speakerLabel, speakerHelp,
      ]),
    ]);
    parts.push(labelled(doc, 'analysis-search', analysisText('words.search', language), search),
      labelled(doc, 'analysis-word-visibility', analysisText('work.visibility', language), visibility));
    if (modes.includes('narrow')) parts.push(element(doc, 'p', { className: 'analysis-muted analysis-word-help', text: analysisText('work.visibilityHelp', language) }));
    parts.push(advanced);
    reflect = (state) => {
      visibility.value = visibilityOf(state.filters);
      if (doc.activeElement !== search) search.value = state.query;
      sort.value = `${state.sort.by}:${state.sort.dir}`;
      posSelect.value = state.filters.pos?.[0] ?? '';
      windowSelect.value = String(state.windowWords ?? DEFAULT_WINDOW_WORDS);
      scope.value = state.scope.kind;
      dialog.value = state.filters.dialog;
      renderSpeakers(state);
    };
  } else {
    const n = select(
      doc,
      [2, 3, 4, 5].map((value) => [String(value), analysisText('words.nWords', language, { n: value })]),
      (value) => actions.configure({ n: Number(value) })
    );
    const minCount = numberInput(doc, model.state.minCount, 2, 100000, (value) =>
      actions.configure({ minCount: value })
    );
    parts.push(
      labelled(doc, 'analysis-n', analysisText('words.n', language), n),
      labelled(doc, 'analysis-mincount', analysisText('words.minCount', language), minCount)
    );
    reflect = (state) => {
      n.value = String(state.n);
      scope.value = state.scope.kind;
      dialog.value = state.filters.dialog;
    };
  }
  const loadMoreButton = element(doc, 'button', {
    className: 'analysis-secondary',
    text: analysisText('words.loadMore', language),
    attrs: { type: 'button', hidden: true },
    on: { click: () => actions.loadMore() },
  });
  const cancelButton = element(doc, 'button', {
    className: 'analysis-secondary',
    text: analysisText('words.posCancel', language),
    attrs: { type: 'button', hidden: true },
    on: { click: () => actions.cancelClass?.() },
  });
  if (kind === 'words') parts.push(cancelButton);
  form.append(...parts.map((part) => part));
  return { form, sortLabel, loadMore: loadMoreButton, cancel: cancelButton, reflect, dispose: () => clearTimeout(timer) };
}

function select(doc, options, onChange) {
  const control = doc.createElement('select');
  for (const [value, label] of options) control.append(element(doc, 'option', { text: label, attrs: { value } }));
  control.addEventListener('change', () => onChange(control.value));
  return control;
}

function checkbox(doc, labelText, onChange) {
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.addEventListener('change', () => onChange(input.checked));
  return element(doc, 'label', { className: 'analysis-check' }, [input, element(doc, 'span', { text: labelText })]);
}

function numberInput(doc, value, min, max, onChange) {
  const input = doc.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  input.addEventListener('change', () => {
    const next = Math.min(max, Math.max(min, Math.trunc(Number(input.value) || min)));
    input.value = String(next);
    onChange(next);
  });
  return input;
}

