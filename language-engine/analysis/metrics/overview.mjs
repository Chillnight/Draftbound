// Overview figures: words, characters, sentences, paragraphs, scenes, chapters (EX-S01). Same counting rule as the
// writing statistics for words; scenes include chapters without scenes as one scene (E8).

import { countCharacters } from '../token-index.mjs';
import { wordBounds } from '../aggregate.mjs';

/** Number of units (sentences, paragraphs) that contain at least one word of [lo, hi). `starts` are word indexes. */
function unitsIn(starts, count, lo, hi) {
  let n = 0;
  for (let k = 0; k < starts.length; k++) {
    const from = starts[k];
    const to = k + 1 < starts.length ? starts[k + 1] : count;
    if (from < hi && to > lo) n++;
  }
  return n;
}

/** @implements {import('./registry.mjs').MetricStrategy} */
export class OverviewMetric {
  /**
   * @param {{id:string, unit:string, languageIndependent:boolean, dialogAware?:boolean,
   *          measure:(view:object, selectors:object)=>number, total?:(perScene:number[], views:object[])=>number}} spec
   */
  constructor({ id, unit, languageIndependent, dialogAware = false, measure, total }) {
    this.id = id;
    this.definitionVersion = 'overview-1';
    this.unit = unit;
    this.languageIndependent = languageIndependent;
    this.dialogAware = dialogAware;
    this.needsKey = false;
    this.measure = measure;
    this.total = total ?? ((perScene) => perScene.reduce((a, b) => a + b, 0));
  }

  compute({ views, selectors }) {
    const perValues = views.map((view) => this.measure(view, selectors));
    return {
      value: this.total(perValues, views),
      sampleSize: views.length,
      perScene: views.map((view, i) => ({ sceneId: view.sceneId, value: perValues[i] })),
    };
  }
}

const slicedText = (view) => (view.range ? view.text.slice(view.range.start, view.range.end) : view.text);

export function createOverviewMetrics() {
  return [
    new OverviewMetric({
      id: 'overview.words',
      unit: 'words',
      languageIndependent: true,
      dialogAware: true,
      measure: (view, selectors) => {
        let n = 0;
        for (let i = 0; i < view.index.count; i++) if (selectors.inScope(view, i)) n++;
        return n;
      },
    }),
    new OverviewMetric({
      id: 'overview.characters',
      unit: 'characters',
      languageIndependent: true,
      measure: (view) => (view.range ? countCharacters(slicedText(view)).all : view.index.characters),
    }),
    new OverviewMetric({
      id: 'overview.charactersNoSpaces',
      unit: 'characters',
      languageIndependent: true,
      measure: (view) => (view.range ? countCharacters(slicedText(view)).noSpaces : view.index.charactersNoSpaces),
    }),
    new OverviewMetric({
      id: 'overview.sentences',
      unit: 'sentences',
      languageIndependent: false,
      measure: (view) => {
        const [lo, hi] = wordBounds(view);
        return view.range
          ? unitsIn(view.index.sentenceStarts, view.index.count, lo, hi)
          : view.index.sentenceStarts.length;
      },
    }),
    new OverviewMetric({
      id: 'overview.paragraphs',
      unit: 'paragraphs',
      languageIndependent: true,
      measure: (view) => {
        const [lo, hi] = wordBounds(view);
        return view.range
          ? unitsIn(view.index.paragraphStarts, view.index.count, lo, hi)
          : view.index.paragraphStarts.length;
      },
    }),
    new OverviewMetric({ id: 'overview.scenes', unit: 'scenes', languageIndependent: true, measure: () => 1 }),
    new OverviewMetric({
      id: 'overview.chapters',
      unit: 'chapters',
      languageIndependent: true,
      measure: () => 1,
      total: (_perScene, views) => new Set(views.map((view) => view.chapterId)).size,
    }),
  ];
}
