// W6-Nacharbeit-3: style sessions of the F7 scene style pass (checkScope 'style').
//
// A scene longer than one transport piece (STYLE_PIECE_MAX_UNITS) reaches the background process in several pieces. The
// five review-scope rules (DB-FICTION-DE-0002, DB-FICTION-0004, -0006, -0008, DB-AUTHOR-STYLE-0002) judge runs, chains and
// phrase counts of unbounded length, so per-piece results cannot be merged exactly. A style session therefore collects the
// pieces of one scene in order (index, offset), and the scene is evaluated once, as a whole, after the last piece: the
// counts and the UTF-16 anchors are exactly those of a whole-scene check. The sessions and the evaluation live in the
// language utility (desktop: Electron utility process, browser: worker thread of the server); the hosts only validate and
// forward each piece, so no transport message exceeds one piece and nothing runs in the renderer or on the HTTP thread.
//
// styleSession (request field, only with checkScope 'style'): { id, index, count, totalUnits }
//   id          [A-Za-z0-9_-]{1,100}, chosen by the client per scene pass
//   index       0 .. count - 1, pieces in order
//   count       number of pieces (1 .. STYLE_SESSION_MAX_PIECES)
//   totalUnits  UTF-16 length of the whole scene (1 .. STYLE_SCENE_MAX_UNITS); the piece offsets must be contiguous
// A new session (index 0) of an owner replaces that owner's open session (one F7 scene at a time per project). Any order
// error drops the session. Sessions expire after STYLE_SESSION_TTL_MS without a piece. PURE: no Node-only APIs.

export const STYLE_PIECE_MAX_UNITS = 500_000;
export const STYLE_SCENE_MAX_UNITS = 16_000_000;
export const STYLE_SESSION_MAX_PIECES = Math.ceil(STYLE_SCENE_MAX_UNITS / 1_000);
export const STYLE_SESSION_TTL_MS = 120_000;
export const STYLE_SESSION_MAX_OPEN = 4;

export class StyleSessionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StyleSessionError';
    this.code = 'INVALID_STYLE_SESSION';
  }
}

/** undefined, or a validated { id, index, count, totalUnits }; throws StyleSessionError on anything else. */
export function normalizeStyleSession(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new StyleSessionError('Invalid style session.');
  const keys = Object.keys(value);
  if (keys.some((key) => !['id', 'index', 'count', 'totalUnits'].includes(key)))
    throw new StyleSessionError('Invalid style session.');
  const { id, index, count, totalUnits } = value;
  if (
    typeof id !== 'string' ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > STYLE_SESSION_MAX_PIECES ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= count ||
    !Number.isSafeInteger(totalUnits) ||
    totalUnits < 1 ||
    totalUnits > STYLE_SCENE_MAX_UNITS
  ) {
    throw new StyleSessionError('Invalid style session.');
  }
  return { id, index, count, totalUnits };
}

/**
 * Session store of one host. accept({ owner, sceneId, session, text, offset }) adds one piece and returns
 * { done: false, received, count } or, after the last piece, { done: true, text } (the whole scene). Errors throw
 * StyleSessionError and drop the session. drop(id), dropOwner(owner), clear(), size() for cancellation and resets.
 */
export function createStyleSessions({
  ttlMs = STYLE_SESSION_TTL_MS,
  maxOpen = STYLE_SESSION_MAX_OPEN,
  now = () => Date.now(),
} = {}) {
  const sessions = new Map();
  const sweep = () => {
    const limit = now() - ttlMs;
    for (const [id, entry] of sessions) if (entry.touched < limit) sessions.delete(id);
  };
  const fail = (id, message) => {
    sessions.delete(id);
    throw new StyleSessionError(message);
  };
  function accept({ owner, sceneId, session, text, offset }) {
    sweep();
    if (
      typeof owner !== 'string' ||
      !owner ||
      typeof sceneId !== 'string' ||
      !sceneId ||
      typeof text !== 'string' ||
      text.length > STYLE_PIECE_MAX_UNITS ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    ) {
      throw new StyleSessionError('Invalid style piece.');
    }
    const { id, index, count, totalUnits } = session;
    if (index === 0) {
      for (const [other, entry] of sessions) if (entry.owner === owner || other === id) sessions.delete(other);
      while (sessions.size >= maxOpen) {
        const oldest = [...sessions.entries()].sort((a, b) => a[1].touched - b[1].touched)[0][0];
        sessions.delete(oldest);
      }
      sessions.set(id, { owner, sceneId, count, totalUnits, next: 0, length: 0, parts: [], touched: now() });
    }
    const entry = sessions.get(id);
    if (!entry) throw new StyleSessionError('The style session is unknown or expired.');
    if (entry.owner !== owner || entry.sceneId !== sceneId || entry.count !== count || entry.totalUnits !== totalUnits)
      fail(id, 'The style session does not match its piece.');
    if (index !== entry.next || offset !== entry.length) fail(id, 'Style pieces must arrive in order.');
    if (text.length === 0 && count > 1) fail(id, 'An empty style piece is not allowed.');
    if (entry.length + text.length > entry.totalUnits) fail(id, 'The style pieces exceed the declared scene length.');
    entry.parts.push(text);
    entry.length += text.length;
    entry.next += 1;
    entry.touched = now();
    if (entry.next < entry.count) return { done: false, received: entry.next, count: entry.count };
    sessions.delete(id);
    if (entry.length !== entry.totalUnits)
      throw new StyleSessionError('The style pieces do not cover the declared scene length.');
    return { done: true, text: entry.parts.length === 1 ? entry.parts[0] : entry.parts.join('') };
  }
  return {
    accept,
    drop: (id) => sessions.delete(id),
    dropOwner: (owner) => {
      for (const [id, entry] of sessions) if (entry.owner === owner) sessions.delete(id);
    },
    clear: () => sessions.clear(),
    size: () => {
      sweep();
      return sessions.size;
    },
  };
}
