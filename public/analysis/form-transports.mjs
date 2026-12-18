// Transports of the language bridge (package M1-K): the two ways from the renderer to the language utility.
//  - desktop: `window.writingDesktop.language` (preload): `status` tells whether the utility is idle, `context` carries
//    the request (IPC to the main process, from there to the utility process).
//  - browser: `POST /api/language/context` of the local server, which hands the request to the worker of the browser host.
// Both deliver the same `ContextResponse`. A transport does not know the analysis; it probes, sends and names failures.
// No import from outside the analysis folder: the host passes the objects in (dependency injection).

/** @typedef {{ready:boolean, idle?:boolean, reason?:string}} TransportProbe  idle: nothing runs or waits in the utility */
/**
 * @typedef {Object} FormsTransport
 * @property {'desktop'|'browser'} kind
 * @property {()=>Promise<TransportProbe>} probe
 * @property {(request:object, options?:{signal?:AbortSignal})=>Promise<object>} context
 */

/** Failure kinds the bridge reacts to differently. */
export const TRANSPORT_ERROR = Object.freeze({
  BUSY: 'busy',
  TIMEOUT: 'timeout',
  CLOSED: 'closed',
  INVALID: 'invalid',
  FAILED: 'failed',
});

export class TransportError extends Error {
  /** @param {string} kind one of TRANSPORT_ERROR @param {string} [detail] a short code, never text of the manuscript */
  constructor(kind, detail = '') {
    super(`E_FORMS_TRANSPORT:${kind}${detail ? `:${detail}` : ''}`);
    this.name = 'TransportError';
    this.kind = kind;
  }
}

/** Failure kind of whatever a transport threw (IPC errors carry the code or text of the remote error). */
export function classifyTransportError(error) {
  if (error instanceof TransportError) return error.kind;
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  if (/QUEUE_FULL|queue is busy|BUSY/iu.test(text)) return TRANSPORT_ERROR.BUSY;
  if (/TIMEOUT|timed out/iu.test(text)) return TRANSPORT_ERROR.TIMEOUT;
  if (/CLOSED|is closed/iu.test(text)) return TRANSPORT_ERROR.CLOSED;
  if (/INVALID_CONTEXT_REQUEST|Invalid context request/iu.test(text)) return TRANSPORT_ERROR.INVALID;
  return TRANSPORT_ERROR.FAILED;
}

/**
 * Desktop: the preload object `window.writingDesktop.language`. Idle means the utility has no running and no waiting request
 * (the numbers are those of the process manager, read before the status request itself is queued).
 * @param {{status:()=>Promise<any>, context:(request:object)=>Promise<any>}} api
 * @returns {FormsTransport}
 */
export function createDesktopTransport(api) {
  return {
    kind: 'desktop',
    async probe() {
      const service = (await api.status())?.service;
      if (!service || service.closed === true) return { ready: false, reason: 'utility-closed' };
      if (service.ready !== true) return { ready: false, reason: 'utility-not-ready' };
      return { ready: true, idle: (service.activeRequests ?? 0) === 0 && (service.queuedRequests ?? 0) === 0 };
    },
    context: (request) => api.context(request),
  };
}

/**
 * Browser: the local server. There is no status route and no queue for form requests (the browser host limits only its check
 * batches), so the transport cannot see whether the worker is busy. What protects the live check here is the quiet moment in
 * the editor, one request at a time, and the fixed limits of a form request in the utility (at most 1,000 forms, a few ms).
 * A `503` of the server (any other cause) is read as busy.
 * @param {{fetcher?:typeof fetch, baseUrl?:string}} [options]
 * @returns {FormsTransport}
 */
export function createBrowserTransport({ fetcher = globalThis.fetch, baseUrl = '' } = {}) {
  return {
    kind: 'browser',
    probe: async () =>
      typeof fetcher === 'function' ? { ready: true, idle: true } : { ready: false, reason: 'no-fetch' },
    async context(request, { signal } = {}) {
      const response = await fetcher(`${baseUrl}/api/language/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal,
      });
      if (response.status === 503) throw new TransportError(TRANSPORT_ERROR.BUSY, '503');
      if (response.status === 400 || response.status === 409)
        throw new TransportError(TRANSPORT_ERROR.INVALID, String(response.status));
      if (!response.ok) throw new TransportError(TRANSPORT_ERROR.FAILED, String(response.status));
      return response.json();
    },
  };
}

/**
 * The transport of this host, or null when there is none (then readings stay unavailable).
 * @param {{writingDesktop?:{language?:object}, fetch?:typeof fetch, location?:{protocol?:string}}} host `window` or a stand-in
 * @returns {FormsTransport|null}
 */
export function detectTransport(host) {
  const api = host?.writingDesktop?.language;
  if (api && typeof api.context === 'function' && typeof api.status === 'function') return createDesktopTransport(api);
  if (!api && /^https?:$/u.test(host?.location?.protocol ?? '') && typeof host?.fetch === 'function')
    return createBrowserTransport({ fetcher: host.fetch.bind(host) });
  return null;
}
