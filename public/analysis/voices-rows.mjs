// The rows of the voice comparison (package M3-5, R-07, EX-R07), built from the answer of `analysis:voices`: one column per figure, one row per
// number, side by side with no order of rank, no ideal and no grade. A figure with less than the minimum data has its three numbers and no
// profile ("zu wenig Daten"): its cells in the profile rows are empty. Every number has the places it counts (`places`: the kind and the key
// that the model asks for). Pure functions, no state, no text of the manuscript (the answer holds forms and numbers only).

/** The style figures in the order of the table: the id of the metric and the key of its label. */
export const INDICATOR_ROWS = Object.freeze([
  ['style.passive', 'passive'],
  ['style.functionVerb', 'functionVerb'],
  ['style.nominal', 'nominal'],
  ['style.filler', 'filler'],
]);

const cell = (value, places = null, digits = 0) => ({ value, digits, places });
const spans = { kind: 'spans' };
const sentences = { kind: 'sentences' };

/**
 * @param {{figures:object[]}} result the answer of a profile request
 * @param {Map<string,string>} titles figure id to title
 * @returns {{figures:{worldId:string, title:string, enough:boolean, sample:object, short:object, minimum:object}[],
 *   rows:{id:string, group:string, cells:({value:number|null, digits:number, places:object|null}|null)[]}[],
 *   indicators:{status:string, reason?:string}[], profiles:object[]}}
 */
export function voiceRowsOf(result, titles) {
  const figures = result.figures.map((figure) => ({
    worldId: figure.worldId,
    title: titles.get(figure.worldId) ?? figure.worldId,
    enough: figure.enough,
    sample: figure.sample,
    short: figure.short,
    minimum: figure.minimum,
  }));
  const each = (pick) => result.figures.map((figure) => pick(figure));
  const profileCell = (pick) => each((figure) => (figure.profile === null ? null : pick(figure.profile, figure)));
  const rows = [
    { id: 'contributions', group: 'sample', cells: each((f) => cell(f.sample.contributions, spans)) },
    { id: 'words', group: 'sample', cells: each((f) => cell(f.sample.words, spans)) },
    { id: 'scenes', group: 'sample', cells: each((f) => cell(f.sample.scenes, spans)) },
    { id: 'authorWords', group: 'sample', cells: each((f) => cell(f.sample.authorWords, { kind: 'author' })) },
    {
      id: 'sentenceCount',
      group: 'sentences',
      cells: profileCell((p) => (p.sentences ? cell(p.sentences.count, sentences) : null)),
    },
    {
      id: 'sentenceMedian',
      group: 'sentences',
      cells: profileCell((p) => (p.sentences ? cell(p.sentences.median, sentences, 1) : null)),
    },
    {
      id: 'sentenceP90',
      group: 'sentences',
      cells: profileCell((p) => (p.sentences ? cell(p.sentences.p90, sentences) : null)),
    },
    {
      id: 'sentenceMean',
      group: 'sentences',
      cells: profileCell((p) => (p.sentences ? cell(p.sentences.mean, sentences, 1) : null)),
    },
    {
      id: 'sentenceLongest',
      group: 'sentences',
      cells: profileCell((p) => (p.sentences ? cell(p.sentences.longest, sentences) : null)),
    },
    { id: 'du', group: 'address', cells: profileCell((p) => cell(p.address.du, { kind: 'address', key: 'du' })) },
    {
      id: 'duPerThousand',
      group: 'address',
      cells: profileCell((p) => cell(p.address.duPerThousand, { kind: 'address', key: 'du' }, 1)),
    },
    { id: 'sie', group: 'address', cells: profileCell((p) => cell(p.address.sie, { kind: 'address', key: 'sie' })) },
    {
      id: 'siePerThousand',
      group: 'address',
      cells: profileCell((p) => cell(p.address.siePerThousand, { kind: 'address', key: 'sie' }, 1)),
    },
  ];
  for (const [id, label] of INDICATOR_ROWS) {
    rows.push({
      id: label,
      group: 'indicators',
      cells: profileCell((p) => {
        const row = p.indicators.rows.find((entry) => entry.id === id);
        return row === undefined ? null : cell(row.perThousand, { kind: 'indicator', key: id }, 1);
      }),
    });
  }
  return {
    figures,
    rows,
    indicators: each((figure) => (figure.profile === null ? { status: 'none' } : figure.profile.indicators)),
    profiles: each((figure) => figure.profile),
  };
}

/** Is any style figure of the answer still waiting for the readings of word forms (or for the bridge that brings them)? */
export function waitingForReadings(result) {
  return result.figures.some(
    (figure) =>
      figure.profile !== null &&
      (figure.profile.indicators.status === 'updating' ||
        (figure.profile.indicators.status === 'unavailable' &&
          figure.profile.indicators.reason === 'lemma-unavailable'))
  );
}
