import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SeriesLibrary } from '../series.mjs';
import { createConversionJobs } from './conversion-jobs.mjs';

const PLAN_TTL = 15 * 60 * 1000;
const REQUIRED_KINDS = new Set(['legacy', 'mixed']);
const PUBLIC_INSPECTION_FIELDS = [
  'kind', 'projectId', 'title', 'sourceSchema', 'targetSchema', 'revision', 'identity', 'reason', 'code',
  'migrationId', 'historyMinimumSchema', 'seriesId', 'sourceStorage', 'targetStorage',
];
const FINAL_STATES = new Set(['completed', 'failed', 'cancelled']);
const pathIdentity = value => typeof value === 'string' ? path.resolve(value).toLowerCase() : null;

function safeInspection(value, planToken) {
  const result = {};
  for (const key of PUBLIC_INSPECTION_FIELDS) {
    const field = value?.[key];
    if (typeof field === 'string' || Number.isSafeInteger(field)) result[key] = field;
  }
  if (typeof planToken === 'string') result.planToken = planToken;
  return result;
}

function safeCheckpoint(value) {
  return {
    id: value.id,
    name: value.name,
    createdAt: value.createdAt,
    projectId: value.projectId,
    title: value.title,
    sourceSchema: value.sourceSchema,
    targetSchema: value.targetSchema,
    sourceKind: value.sourceKind,
    ...(value.targetStorage === 'full-v2' ? { sourceStorage: value.sourceStorage, targetStorage: value.targetStorage } : {}),
  };
}

export function createConversionIpc({
  jobs,
  owner,
  getLibrary,
  getBackupRoot,
  checkDirectories,
  getRecoveryRoot,
  projectMemory,
  enforceFullProject = false,
  emit = () => {},
  openProject,
  dialog,
  window,
  tr = (de) => de,
}) {
  if (!jobs || typeof jobs.run !== 'function') throw new TypeError('Conversion IPC needs storage jobs.');
  if (typeof getLibrary !== 'function' || typeof getBackupRoot !== 'function') throw new TypeError('Conversion IPC needs library and backup resolvers.');
  if (typeof openProject !== 'function') throw new TypeError('Conversion IPC needs an openProject callback.');

  const plans = new Map();
  let activeOpenJobId = null;
  let openGeneration = 0;
  const projectOpens = createConversionJobs({
    jobs,
    emit: event => {
      if (event?.jobId === activeOpenJobId && FINAL_STATES.has(event.state)) activeOpenJobId = null;
      emit(event);
    },
    openResult: directory => openProject(directory),
  });

  async function inspectDirectory(directory, libraryRoot, { mode, title, generation, editorPreflight } = {}) {
    const now = Date.now();
    for (const [token, record] of plans) if (now > record.expiresAt) plans.delete(token);
    const backupRoot = getBackupRoot();
    if (!backupRoot) throw Object.assign(new Error('The project backup location is not available.'), { code: 'E_STORAGE_UNAVAILABLE' });
    const destinationLibraryRoot = getLibrary()?.root ?? null;
    const recoveryRoot = getRecoveryRoot?.() ?? undefined;
    if (checkDirectories) await checkDirectories([directory, backupRoot, recoveryRoot, destinationLibraryRoot]);
    const plan = await jobs.run('conversion.inspect', {
      enforceFullProject,
      ...(editorPreflight && enforceFullProject && { editorPreflight:true }),
      ...(projectMemory && { maxProjectBytes: projectMemory.limit('open') }),
      directory,
      libraryRoot,
      mode: mode ?? 'in-place',
      backupRoot,
      recoveryRoot,
      owner,
    }, { lane: 'bulk' });
    if (!plan || typeof plan.kind !== 'string') throw Object.assign(new Error('The conversion inspection is incomplete.'), { code: 'E_STORAGE_CORRUPT' });
    if (REQUIRED_KINDS.has(plan.kind) && !recoveryRoot) {
      return safeInspection({ ...plan, kind: 'invalid', code: 'E_STORAGE_UNAVAILABLE', reason: 'recovery-store-unavailable' });
    }
    if (!REQUIRED_KINDS.has(plan.kind) && mode !== 'import-copy') return safeInspection(plan);
    const planToken = randomUUID();
    plans.set(planToken, {
      plan,
      directory,
      libraryRoot,
      destinationLibraryRoot,
      backupRoot,
      recoveryRoot,
      mode,
      title,
      generation,
      expiresAt: Date.now() + PLAN_TTL,
    });
    return safeInspection(plan, planToken);
  }

  async function inspectProject(id, { editorPreflight = false } = {}) {
    const library = getLibrary();
    if (!library || typeof id !== 'string' || !id) throw Object.assign(new Error('Project library not configured.'), { code: 'E_STORAGE_INVALID_INPUT' });
    const generation = ++openGeneration;
    const directory = await library.resolveDirectory(id);
    return inspectDirectory(directory, library.root, { mode: 'in-place', generation, editorPreflight });
  }

  function takePlan(planToken, { mode, projectId } = {}) {
    const record = plans.get(planToken);
    plans.delete(planToken);
    if (!record || Date.now() > record.expiresAt || (mode && record.mode !== mode) ||
        (projectId && record.plan.projectId !== projectId)) {
      throw Object.assign(new Error('The conversion decision expired. Inspect the project again.'), { code: 'E_STORAGE_CONFLICT' });
    }
    return record;
  }

  function assertBindings(record, library) {
    if (!library || pathIdentity(library.root) !== pathIdentity(record.destinationLibraryRoot) ||
        pathIdentity(getBackupRoot()) !== pathIdentity(record.backupRoot) ||
        pathIdentity(getRecoveryRoot?.() ?? undefined) !== pathIdentity(record.recoveryRoot)) {
      throw Object.assign(new Error('Storage locations changed after inspection. Inspect the project again.'), { code: 'E_STORAGE_CONFLICT' });
    }
  }

  function startManagedConversion(options) {
    if (activeOpenJobId && !FINAL_STATES.has(projectOpens.status(activeOpenJobId).state)) {
      throw Object.assign(new Error('Another project conversion is already running.'), { code: 'E_STORAGE_BUSY' });
    }
    const started = projectOpens.start({ ...options, enforceFullProject,
      ...(projectMemory && { maxProjectBytes: projectMemory.limit('open') }) });
    activeOpenJobId = started.jobId;
    return started;
  }

  async function startProjectOpen({ id, planToken } = {}) {
    const library = getLibrary();
    if (!library || typeof id !== 'string' || !id || typeof planToken !== 'string') {
      throw Object.assign(new Error('Invalid conversion request.'), { code: 'E_STORAGE_INVALID_INPUT' });
    }
    const record = takePlan(planToken, { mode: 'in-place' });
    assertBindings(record, library);
    if (record.generation !== openGeneration) throw Object.assign(new Error('The selected project changed after inspection.'), { code: 'E_STORAGE_CONFLICT' });
    const directory = await library.resolveDirectory(id);
    if (path.resolve(directory).toLowerCase() !== path.resolve(record.directory).toLowerCase()) {
      throw Object.assign(new Error('The selected project changed after inspection.'), { code: 'E_STORAGE_CONFLICT' });
    }
    return startManagedConversion({
      directory,
      libraryRoot: record.libraryRoot,
      mode: 'in-place',
      backupRoot: record.backupRoot,
      recoveryRoot: record.recoveryRoot,
      owner,
      plan: record.plan,
      onOpen: directory => {
        if (record.generation !== openGeneration) return { status: 'stale' };
        return openProject(directory);
      },
    });
  }

  async function startSeriesSearchOpen({ guard, planToken, verifyOpen } = {}) {
    const library = getLibrary();
    if (!library || typeof guard?.directory !== 'string' || typeof guard.bookId !== 'string' ||
        typeof guard.id !== 'string' || typeof planToken !== 'string' || typeof verifyOpen !== 'function') {
      throw Object.assign(new Error('Invalid series search conversion request.'), { code: 'E_STORAGE_INVALID_INPUT' });
    }
    const record = takePlan(planToken, { mode: 'in-place' });
    assertBindings(record, library);
    const directory = await library.resolveDirectory(guard.directory);
    if (record.generation !== openGeneration || path.resolve(record.directory).toLowerCase() !== path.resolve(directory).toLowerCase() ||
        record.plan.projectId !== guard.bookId || record.plan.seriesId !== guard.id) {
      throw Object.assign(new Error('The selected series book changed after inspection.'), { code: 'E_STORAGE_CONFLICT' });
    }
    if (!REQUIRED_KINDS.has(record.plan.kind)) {
      throw Object.assign(new Error('The selected series book does not need a conversion.'), { code: 'E_STORAGE_INVALID_INPUT' });
    }
    return startManagedConversion({
      directory: record.directory,
      libraryRoot: record.libraryRoot,
      mode: 'in-place',
      backupRoot: record.backupRoot,
      recoveryRoot: record.recoveryRoot,
      owner,
      plan: record.plan,
      onOpen: async directory => {
        if (record.generation !== openGeneration) return { status: 'stale' };
        const selected = await verifyOpen();
        if (!selected) return { status: 'stale' };
        const entry = record.plan.kind === 'mixed'
          ? await library.open(directory, { includeRevision: true })
          : selected;
        if (!entry || path.resolve(entry.directory).toLowerCase() !== path.resolve(directory).toLowerCase()) return { status: 'stale' };
        const opened = await openProject(directory, { readVerifiedEntry: async () => entry, expectedRevision: entry.revision });
        return opened?.stale ? { status: 'stale' } : { status: 'opened', ...(opened?.warning ? { warning: opened.warning } : {}) };
      },
    });
  }

  async function inspectExternal(directory, { title } = {}) {
    const library = getLibrary();
    if (!library) throw Object.assign(new Error('Project library not configured.'), { code: 'E_STORAGE_UNAVAILABLE' });
    const generation = ++openGeneration;
    return inspectDirectory(directory, path.dirname(directory), { mode: 'import-copy', title, generation });
  }

  async function startExternalConversion({ planToken } = {}) {
    const record = takePlan(planToken, { mode: 'import-copy' });
    const library = getLibrary();
    if (!library || !record.directory || !REQUIRED_KINDS.has(record.plan.kind)) throw Object.assign(new Error('The selected source does not need a conversion copy.'), { code: 'E_STORAGE_INVALID_INPUT' });
    assertBindings(record, library);
    if (record.generation !== openGeneration) throw Object.assign(new Error('The selected source changed after inspection.'), { code: 'E_STORAGE_CONFLICT' });
    return startManagedConversion({
      directory: record.directory,
      libraryRoot: record.libraryRoot,
      backupRoot: record.backupRoot,
      recoveryRoot: record.recoveryRoot,
      destinationLibraryRoot: record.destinationLibraryRoot,
      owner,
      ...(record.title ? { title: record.title } : {}),
      mode: 'import-copy',
      plan: record.plan,
      onOpen: directory => {
        if (record.generation !== openGeneration) return { status: 'stale' };
        return openProject(directory);
      },
    });
  }

  async function importExternalReady({ planToken } = {}) {
    const record = takePlan(planToken, { mode: 'import-copy' });
    const library = getLibrary();
    if (!library || !record.directory || record.plan.kind !== 'ready') throw Object.assign(new Error('The selected source is not ready to import.'), { code: 'E_STORAGE_INVALID_INPUT' });
    assertBindings(record, library);
    if (record.generation !== openGeneration) throw Object.assign(new Error('The selected source changed after inspection.'), { code: 'E_STORAGE_CONFLICT' });
    const currentPlan = await jobs.run('conversion.inspect', {
      enforceFullProject,
      ...(projectMemory && { maxProjectBytes: projectMemory.limit('open') }),
      directory: record.directory,
      libraryRoot: record.libraryRoot,
      mode: 'import-copy',
      backupRoot: record.backupRoot,
      recoveryRoot: record.recoveryRoot,
      owner,
    }, { lane: 'bulk' });
    if (currentPlan?.kind !== 'ready' || currentPlan.identity !== record.plan.identity ||
        currentPlan.projectSha256 !== record.plan.projectSha256) {
      const inspection = await inspectDirectory(record.directory, record.libraryRoot, {
        mode: 'import-copy',
        title: record.title,
        generation: record.generation,
      });
      return { status: 'reinspect', inspection };
    }
    const seriesBible = record.plan.seriesId
      ? await new SeriesLibrary(record.libraryRoot).exportBible(record.plan.seriesId)
      : undefined;
    const imported = await library.importExisting(record.directory, {
      title: record.title,
      seriesBible,
      expectedReadyRevision: record.plan.projectSha256 ?? true,
    });
    if (record.generation !== openGeneration) return { status: 'stale' };
    const opened = await openProject(imported.directory);
    return opened?.stale ? { status: 'stale' } : { status: 'opened', ...(opened?.warning ? { warning: opened.warning } : {}) };
  }

  async function wait(jobId) { return projectOpens.wait(jobId); }
  function cancel(jobId) { return projectOpens.cancel(jobId); }
  function status(jobId) { return projectOpens.status(jobId); }
  function noteOpenRequest() { return ++openGeneration; }

  async function list() {
    const backupRoot = getBackupRoot();
    if (!backupRoot) return [];
    const items = await jobs.run('conversion.list', { backupRoot }, { lane: 'bulk' });
    return Array.isArray(items) ? items.map(safeCheckpoint) : [];
  }

  async function restoreCopy({ id } = {}) {
    const library = getLibrary();
    const backupRoot = getBackupRoot();
    if (!library || !backupRoot || typeof id !== 'string' || !id) throw Object.assign(new Error('Invalid conversion checkpoint.'), { code: 'E_STORAGE_INVALID_INPUT' });
    if (!dialog || typeof dialog.showOpenDialog !== 'function') throw Object.assign(new Error('A folder chooser is not available.'), { code: 'E_STORAGE_UNAVAILABLE' });
    const selected = await dialog.showOpenDialog(window, {
      title: tr('Leeren Wiederherstellungsordner wählen', 'Choose an empty restore folder'),
      properties: ['openDirectory', 'promptToCreate'],
    });
    if (selected.canceled || !selected.filePaths?.[0]) return { cancelled: true };
    const destination = selected.filePaths[0];
    if (checkDirectories) await checkDirectories([destination]);
    const libraryRoot = library.root;
    const relative = path.relative(path.resolve(libraryRoot).toLowerCase(), path.resolve(destination).toLowerCase());
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw Object.assign(new Error(tr('Wähle einen leeren Ordner außerhalb der Projektbibliothek.', 'Choose an empty folder outside the project library.')), { code: 'E_STORAGE_UNSAFE_PATH' });
    }
    const restored = await jobs.run('conversion.restore', {
      backupRoot,
      id,
      destination,
      libraryRoot,
      recoveryRoot: getRecoveryRoot?.() ?? undefined,
      owner,
    }, { lane: 'bulk' });
    return { restored: true, sourceKind: restored.archivePath ? 'archive' : 'book' };
  }

  return {
    get running() { return !!activeOpenJobId && !FINAL_STATES.has(projectOpens.status(activeOpenJobId).state); },
    inspectProject,
    inspectExternal,
    startProjectOpen,
    startSeriesSearchOpen,
    startExternalConversion,
    importExternalReady,
    wait,
    cancel,
    status,
    noteOpenRequest,
    list,
    restoreCopy,
    _inspectDirectory: inspectDirectory,
    _takePlan: takePlan,
  };
}
