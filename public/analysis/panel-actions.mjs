// What the user does in the open panel (package M1-B, split out of the controller): changing the layout, configuring the
// word lists, opening the places of a figure, pinning words, switching the analysis on or off and retrying. The controller
// owns the session and hands over what these actions need as functions.

import { visibilityOf } from './word-visibility.mjs';
import { normalizeLayout, writeLayout } from './layout-store.mjs';
import { readAuthorAnalysis, withMainSwitch, withPins } from './panel-settings.mjs';

/**
 * @param {object} ctx
 * @param {Document} ctx.doc
 * @param {Storage|undefined} ctx.storage
 * @param {()=>object|null} ctx.session the open session, null while the panel is closed
 * @param {object} ctx.deps the dependencies of the panel (`getProject`)
 * @param {object} ctx.client the analysis client
 * @param {object} ctx.lifecycle the panel lifecycle
 * @param {(kind:string)=>object} ctx.scopeOf
 * @param {(error:unknown)=>void} ctx.report
 * @param {()=>object} ctx.safeField the validated project field
 * @param {(field:object)=>void} ctx.storeField stores the field and reports the change to the app
 * @param {()=>string} ctx.projectKey
 * @param {()=>void} ctx.scheduleStatus
 * @param {(name:string)=>void} ctx.showSection
 * @param {()=>void} ctx.afterSwitch what follows a change of the main switch (readings bridge, figures)
 * @param {()=>void} ctx.syncReadings starts or stops the bridge to the readings to match the need (the word class filter)
 * @param {()=>void} ctx.refreshAll
 */
export function createPanelActions(ctx) {
  const { storage, deps, client, lifecycle, report } = ctx;

  function closePlacesForOwner(session, ownerSection) {
    if (!session || session.view.placesSection !== ownerSection) return;
    session.view.hidePlaces({ restoreFocus: false });
    session.places.clear({ lost: false });
  }

  const queryKey = (state) => JSON.stringify([state.scope, state.filters]);

  function saveLayout(patch) {
    const session = ctx.session();
    if (!session) return;
    session.layout = normalizeLayout({ ...session.layout, ...patch });
    writeLayout(storage, ctx.projectKey(), session.layout);
  }

  function configureWords(model, patch) {
    const session = ctx.session();
    const ownerSection = model === session?.ngrams ? 'ngrams' : 'words';
    const previousState = model.state;
    const previousQuery = queryKey(model.state);
    const next = { ...patch };
    if (patch.scope) next.scope = ctx.scopeOf(patch.scope.kind);
    try {
      model.configure(next);
    } catch (error) {
      report(error);
      return;
    }
    if (ownerSection === 'words' && patch.filters && 'excludeArticleConjunctions' in patch.filters) {
      saveLayout({ wordVisibility: visibilityOf(model.state.filters) });
    }
    if (queryKey(model.state) !== previousQuery) {
      closePlacesForOwner(session, ownerSection);
      const sharedFilterChanged =
        ownerSection === 'words' &&
        previousState.filters.manuscriptOnly !== model.state.filters.manuscriptOnly;
      if (sharedFilterChanged && ['rhythm', 'style', 'compass'].includes(session?.view.placesSection)) {
        closePlacesForOwner(session, session.view.placesSection);
      }
    }
    if (patch.filters && 'pos' in patch.filters) ctx.syncReadings(); // choosing a class loads the readings, clearing it gives them back
    model.reload().then(ctx.scheduleStatus);
  }

  return {
    saveLayout,
    configureWords,
    /** Cancels the loading of the readings: the word class filter is cleared, the readings go back, the list shows all words again. */
    cancelWordClass: (model) => configureWords(model, { filters: { pos: [] } }),
    /** Places of a figure or list row, with the scope and filters of the word list the user came from. */
    openPlaces(source, ownerSection, trigger) {
      const session = ctx.session();
      if (!session) return;
      const section = ownerSection ?? session.view.section;
      const from = section === 'ngrams' ? session.ngrams : session.words;
      const scope = source.scope ?? from.state.scope;
      const filters = source.filters
        ? { ...source.filters }
        : { ...from.state.filters, ...(source.sourceKind === 'metric' ? { manuscriptOnly: true } : {}) };
      const opening = session.places.open({ source, scope, filters });
      session.view.showPlaces(section, trigger);
      opening.then(ctx.scheduleStatus);
    },
    /** The rhythm and style sections (M2-K): the switch of a section and the places of one of its numbers. */
    board: {
      setSwitch(name, on) {
        const session = ctx.session();
        if (!session) return;
        session.boards.setSwitch(name, on).then(() => {
          if (!on && !session.boards.isOn(name)) closePlacesForOwner(session, name);
          ctx.syncReadings(); // an off section gives the readings back, an on section asks for them
          ctx.scheduleStatus();
        });
      },
      /** Places of a number: the scope (the project unless given), the register of the column and the manuscript filter of the word list. */
      openPlaces(request, trigger) {
        const session = ctx.session();
        if (!session) return;
        const { metricId, register, label, scope = { kind: 'project' } } = request;
        const ownerSection = request.ownerSection ?? session.view.section;
        const filters = {
          dialog: register,
          ...(session.words.state.filters.manuscriptOnly === true ? { manuscriptOnly: true } : {}),
        };
        const opening = session.places.open({ source: { metricId, key: '', label }, scope, filters });
        session.view.showPlaces(ownerSection, trigger);
        opening.then(ctx.scheduleStatus);
      },
    },
    /** Pins are stored in the project; nothing is recounted and no text change is reported (review A2). */
    storePins(keys) {
      try {
        ctx.storeField(withPins(ctx.safeField(), keys));
      } catch (error) {
        report(error);
      }
    },
    async setMainSwitch(on) {
      if (!deps.getProject()) return;
      if (on && deps.admitAnalysis?.() === false) {
        ctx.session()?.view.setSwitch(false);
        ctx.session()?.view.setOff(true);
        return;
      }
      try {
        ctx.storeField(withMainSwitch(readAuthorAnalysis(deps.getProject()), on));
      } catch (error) {
        report(error);
        ctx.session()?.view.setSwitch(!on);
        ctx.session()?.view.setOff(!on);
        return;
      }
      ctx.session()?.view.setOff(!on);
      if (!on) ctx.session()?.comparison?.invalidate('idle');
      await lifecycle.switchChanged();
      ctx.afterSwitch();
    },
    /** Retry: a stale service sends its changes again; the figures are asked anew in every case. */
    async retryAnalysis() {
      if (!ctx.session()) return;
      try {
        if (client.status.state === 'stale') await client.retry();
      } catch (error) {
        report(error);
      }
      ctx.refreshAll();
    },
  };
}
