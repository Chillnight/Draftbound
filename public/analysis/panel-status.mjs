// Status line of the panel: the state of the service and of the figures on screen, with the scope and the filters in use
// (EX-UI05, A-02). Nothing is counted here; the answers come from the analysis and the models. Answers are applied only
// when they are the newest request of the panel and belong to the current service epoch (review A6).

import { describeContext, statusOf, statusTextOf } from './status-vm.mjs';
import { statusFiltersOf } from './speaker-requests.mjs';

const NO_SAMPLE = new Set(['no-sentences', 'no-paragraphs', 'no-words', 'empty-scope']);

/** Reading a new page takes precedence over its retained status. An empty register is a valid metric cell. */
function visibleStatuses(session) {
  const section = session.view.section;
  const states = [];
  function add(state) {
    if (!state || state.phase === 'off') return;
    if (state.phase === 'loading' || state.status === 'loading' || state.refreshing) {
      states.push({ status: 'updating' });
      return;
    }
    const raw = state.status ?? state.phase;
    if (['failed', 'error', 'too-many', 'unavailable'].includes(raw)) {
      states.push({ status: 'unavailable', reason: state.reason ?? raw });
      return;
    }
    const status = state.outdated ? 'stale' : state.incomplete ? 'partial' : raw;
    states.push({ status, reason: state.reason, revision: state.revision });
    if (state.places?.open) add(state.places);
  }
  function addMetric(result) {
    if (result?.status === 'unavailable' && NO_SAMPLE.has(result.reason)) return;
    add(result);
  }
  if (section === 'overview') {
    const { state } = session.overview;
    add(state);
    if (state.phase !== 'loading') Object.values(state.results).forEach(addMetric);
  } else if (section === 'workComparison') add(session.comparison?.profile);
  else if (section === 'words' || section === 'ngrams') add(session[section].state);
  else if (section === 'repetition' || section === 'findings') {
    const state = session.review?.[section]?.state;
    add(state);
    const places = session.review?.places?.state;
    if (section === 'repetition' && state?.phase !== 'loading' && places?.source) add(places);
  } else if (section === 'rhythm' || section === 'style') {
    const state = session.boards?.models?.[section]?.state;
    add(state);
    if (state?.phase === 'ready' && !state.refreshing) {
      for (const registers of Object.values(state.results)) Object.values(registers).forEach(addMetric);
    }
  } else {
    const model = session.sectionModels?.[section];
    add(model?.state);
    if (section === 'compass' && !model?.state.refreshing) model?.state.profile?.rows.forEach(addMetric);
    if (section === 'dialogs') add(model?.distribution?.state);
    if (section === 'voices') add(session.sectionModels?.phases?.state);
  }
  if (session.view.placesVisible) add(session.places.state);
  return states;
}

/**
 * Reads the status of the scope and writes the status line, the retry button and the context line of the open panel.
 * @param {object} options
 * @param {object} options.session the open panel: view, language, overview, words, ngrams, places, statusSequence
 * @param {{request:(kind:string, payload:object)=>Promise<any>, status:{epoch:number}}} options.client the analysis client
 * @param {{isStarted:boolean, isOpen:boolean}} options.lifecycle
 * @param {boolean} options.enabled the main switch of the project
 * @param {{state:{scope:object, filters:object, reason?:string}}} options.from the visible source model or context
 * @param {string} [options.scopeName] the chapter or scene the scope points to, for the context line
 */
export async function updatePanelStatus({ session, client, lifecycle, enabled, from, scopeName }) {
  const token = session.statusSequence.begin();
  const { section, placesVisible } = session.view;
  const { scope, filters } = from.state;
  let reply;
  if (enabled && lifecycle.isStarted) {
    reply = await client.request('status', { scope, filters: statusFiltersOf(filters) })
      .catch(() => ({ status: 'unavailable', reason: 'lost' }));
  }
  if (!session.statusSequence.isCurrent(token)) return;
  if (section !== session.view.section || placesVisible !== session.view.placesVisible) return;
  if (reply && reply.epoch !== undefined && reply.epoch !== client.status.epoch) return;
  const service = !enabled ? { state: 'disabled' } : lifecycle.isOpen ? client.status : { state: 'closed' };
  const resultStates = visibleStatuses(session);
  const status = statusOf({ service, reply, resultStates, empty: from.state.reason === 'reason.empty-scope' });
  session.view.setStatus(statusTextOf(status, session.language));
  session.view.setRetry(status.retry === true);
  const speakerName = filters.speaker
    ? session.words.speakerChoices?.()?.find((entry) => entry.worldId === filters.speaker.worldId)?.title
    : undefined;
  const showInclusion = ['words', 'ngrams', 'rhythm', 'style', 'compass', 'repetition'].includes(session.view.section);
  const described = describeContext({ scope, filters, scopeName, speakerName, showInclusion }, session.language);
  session.view.setContext(`${described.scope} · ${described.filters}`);
}
