// Draftbound Orthos: keyboard neighbours for the suggestion costs (PURE: no fs, no Node-only APIs).
//
// Letters only, lower case. Rows are staggered the way the keys sit on a real keyboard:
//
//   qwertz-de (DE, AT)                       qwertz-ch (CH, Swiss German)
//    q w e r t z u i o p ü                    q w e r t z u i o p ü è
//     a s d f g h j k l ö ä                    a s d f g h j k l ö ä
//      y x c v b n m                            y x c v b n m
//
// The German ß key sits on the number row, next to no letter key of the table, so it has no letter neighbour.
// The Swiss layout has no ß key; its ü position is the German one and it has an è key after ü.
// Geometry: the key centres sit at (x0 + index, row); two letters are neighbours when their centres are at
// most 1.2 key widths apart. For qwertz-de this is the same rule and table as tools/speller-bench/lib/common.mjs,
// so the suggester proposes the same keyboard typos that the bench corpus generates.

const NEIGHBOUR_RADIUS = 1.2;

const ROWS = Object.freeze({
  'qwertz-de': Object.freeze([
    Object.freeze({ y: 0, x0: 0, keys: 'qwertzuiopü' }),
    Object.freeze({ y: 1, x0: 0.5, keys: 'asdfghjklöä' }),
    Object.freeze({ y: 2, x0: 1.0, keys: 'yxcvbnm' }),
  ]),
  'qwertz-ch': Object.freeze([
    Object.freeze({ y: 0, x0: 0, keys: 'qwertzuiopüè' }),
    Object.freeze({ y: 1, x0: 0.5, keys: 'asdfghjklöä' }),
    Object.freeze({ y: 2, x0: 1.0, keys: 'yxcvbnm' }),
  ]),
});

const built = new Map();

function compareUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildLayout(name) {
  const keys = [];
  for (const row of ROWS[name]) {
    Array.from(row.keys).forEach((ch, index) => keys.push({ ch, x: row.x0 + index, y: row.y }));
  }
  const table = new Map();
  for (const a of keys) {
    const list = keys
      .filter((b) => b.ch !== a.ch && Math.hypot(a.x - b.x, a.y - b.y) <= NEIGHBOUR_RADIUS)
      .map((b) => b.ch)
      .sort(compareUnits);
    table.set(a.ch, Object.freeze(list));
  }
  return table;
}

/** Layout names accepted by keyboardNeighbours() and by the suggester's meta.keyboard. */
export const KEYBOARD_LAYOUTS = Object.freeze(Object.keys(ROWS));

/** Layout used for a region when the artifact meta does not name one: CH → qwertz-ch, otherwise qwertz-de. */
export function defaultKeyboardFor(regionCode) {
  return String(regionCode).endsWith('CH') ? 'qwertz-ch' : 'qwertz-de';
}

/**
 * Neighbour table: Map from a lower-case letter to a sorted array of neighbour letters.
 * @param {string | Map | object} spec  a layout name ('qwertz-de' | 'qwertz-ch') or a table
 *   (a Map, or a plain object whose values are strings or arrays of neighbour letters).
 * The returned Map of a layout name is shared: treat it as read-only.
 */
export function keyboardNeighbours(spec) {
  if (spec instanceof Map) return spec;
  if (typeof spec === 'string') {
    if (!Object.hasOwn(ROWS, spec)) throw new RangeError(`Unknown keyboard layout: ${spec}`);
    if (!built.has(spec)) built.set(spec, buildLayout(spec));
    return built.get(spec);
  }
  if (spec !== null && typeof spec === 'object') {
    const table = new Map();
    for (const [key, value] of Object.entries(spec)) {
      table.set(key, Object.freeze(Array.from(value)));
    }
    return table;
  }
  throw new TypeError('keyboardNeighbours: expected a layout name or a neighbour table');
}
