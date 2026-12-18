const PHASES = new Set(['backup', 'verify', 'convert', 'commit']);
const FINAL_STATES = new Set(['completed', 'failed', 'cancelled']);

function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code) ? error.code : 'E_STORAGE_UNAVAILABLE';
}

export function createConversionJobs({ jobs, emit = () => {}, openResult } = {}) {
  if (!jobs || typeof jobs.run !== 'function' || typeof jobs.cancel !== 'function') {
    throw new TypeError('Conversion jobs need storage jobs with run and cancel methods.');
  }

  const records = new Map();

  function publish(record, values = {}) {
    emit({
      jobId: record.jobId,
      kind: 'conversion',
      state: record.state,
      progress: Number.isInteger(values.progress) ? Math.max(0, Math.min(100, values.progress)) : record.progress,
      phase: record.phase,
      ...(Number.isSafeInteger(record.bytesDone) ? { bytesDone: record.bytesDone } : {}),
      ...(Number.isSafeInteger(record.bytesTotal) ? { bytesTotal: record.bytesTotal } : {}),
      ...(record.errorCode ? { errorCode: record.errorCode } : {}),
    });
  }

  function start({ plan, onOpen, ...payload } = {}) {
    if (!plan || typeof plan !== 'object') throw Object.assign(new Error('A conversion plan is required.'), { code: 'E_STORAGE_INVALID_INPUT' });
    const record = { jobId: '', state: 'queued', phase: 'backup', progress: 0, errorCode: null, value: null, promise: null };
    const promise = jobs.run('conversion.run', { ...payload, plan }, {
      lane: 'bulk',
      onProgress: (event) => {
        if (FINAL_STATES.has(record.state)) return;
        record.state = 'running';
        if (PHASES.has(event?.phase)) record.phase = event.phase;
        if (Number.isSafeInteger(event?.bytesDone)) record.bytesDone = event.bytesDone;
        if (Number.isSafeInteger(event?.bytesTotal)) record.bytesTotal = event.bytesTotal;
        if (Number.isInteger(event?.progress)) record.progress = Math.max(0, Math.min(99, event.progress));
        else if (Number.isSafeInteger(event?.bytesDone) && Number.isSafeInteger(event?.bytesTotal) && event.bytesTotal > 0) {
          record.progress = Math.max(0, Math.min(99, Math.floor((event.bytesDone / event.bytesTotal) * 100)));
        }
        publish(record);
      },
    });
    record.jobId = promise.jobId;
    if (typeof record.jobId !== 'string' || record.jobId.length === 0) {
      throw Object.assign(new Error('The conversion worker did not issue a job id.'), { code: 'E_STORAGE_UNAVAILABLE' });
    }
    record.state = 'running';
    records.set(record.jobId, record);
    publish(record);
    record.promise = Promise.resolve(promise).then(async (value) => {
      if (!value || typeof value.directory !== 'string') throw Object.assign(new Error('The conversion result is incomplete.'), { code: 'E_STORAGE_CORRUPT' });
      record.value = value;
      const publishOpen = typeof onOpen === 'function' ? onOpen : openResult;
      if (typeof publishOpen === 'function') record.opened = await publishOpen(value.directory, value);
      record.state = 'completed';
      record.phase = 'commit';
      record.progress = 100;
      publish(record);
      return resultOf(record);
    }).catch((error) => {
      record.state = error?.code === 'E_STORAGE_CANCELLED' ? 'cancelled' : 'failed';
      record.errorCode = safeErrorCode(error);
      record.phase = record.state;
      publish(record);
      return resultOf(record);
    });
    return { jobId: record.jobId };
  }

  function resultOf(record) {
    return {
      jobId: record.jobId,
      state: record.state,
      phase: record.phase,
      ...(record.errorCode ? { errorCode: record.errorCode } : {}),
      ...(record.state === 'completed' && record.value?.copied === true ? { copied: true } : {}),
      ...(record.state === 'completed' ? { opened: record.opened ?? null } : {}),
    };
  }

  function wait(jobId) {
    const record = records.get(jobId);
    if (!record) throw Object.assign(new Error('Unknown conversion job.'), { code: 'E_STORAGE_NOT_FOUND' });
    return record.promise ?? Promise.resolve(resultOf(record));
  }

  function cancel(jobId) {
    const record = records.get(jobId);
    if (!record || FINAL_STATES.has(record.state) || record.phase === 'commit') return false;
    return jobs.cancel(jobId) === true;
  }

  function status(jobId) {
    const record = records.get(jobId);
    if (!record) throw Object.assign(new Error('Unknown conversion job.'), { code: 'E_STORAGE_NOT_FOUND' });
    return resultOf(record);
  }

  return { start, wait, cancel, status };
}
