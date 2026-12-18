// The text of one entry in the lists of hidden items (round 4 of the integration): what is hidden (cluster kind and word, word,
// or rule), where (the place with its quote and scene, the scene, the whole project, all scenes) and how (action and state).
// So the author sees what a revocation brings back. Pure: the texts come from the local table of the panel.

import { analysisText } from './analysis-i18n.mjs';

/** The label stored with a cluster decision: `kind|text`. */
export const clusterLabel = (row) => `${row.kind}|${row.display}`;

/**
 * @param {{group:'cluster'|'word'|'hint', action:string, scopeKind:string, sceneId:string|null, quote?:string, label?:string,
 *          ruleTitle?:string, state:string}} item
 * @param {'de'|'en'} language
 * @param {(sceneId:string)=>{chapterTitle:string,title:string}|undefined} describeScene
 */
export function describeDecision(item, language, describeScene) {
  const t = (key, params) => analysisText(key, language, params);
  const sceneName = () => {
    const scene = item.sceneId ? describeScene?.(item.sceneId) : undefined;
    return scene ? [scene.chapterTitle, scene.title].filter(Boolean).join(' · ') : t('dec.unknownScene');
  };
  let what = '';
  if (item.group === 'hint') what = item.ruleTitle ?? '';
  else if (item.group === 'word') what = `${t('dec.word')} „${item.label ?? ''}“`;
  else {
    const [kind, ...rest] = String(item.label ?? '').split('|');
    const text = rest.join('|');
    what = text ? `${t(`rep.kind.${kind}`)} „${text}“` : item.quote ? `„${item.quote}“` : '';
  }
  let where = '';
  if (item.scopeKind === 'occurrence') where = t('dec.place', { quote: item.quote ?? '', scene: sceneName() });
  else if (item.scopeKind === 'scene') where = t('dec.scene', { scene: sceneName() });
  else if (item.scopeKind === 'project') where = t('dec.project');
  else if (item.scopeKind === 'word') where = t('dec.allScenes');
  const action = item.intentional ? t('person.intentional') : t(`rep.action.${item.action}`);
  return [what, where, action, t(`rep.state.${item.state}`)].filter(Boolean).join(' · ');
}
