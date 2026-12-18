// The turn of the event loop before a heavy request of the analysis worker (see `heavy-requests.mjs`).
//
// Heavy requests answer one after the other, each in one piece. Their garbage is collected by the engine in its own tasks of the
// event loop; behind a chain of requests those tasks wait, and the heap peaks before they run. A turn of the loop gives them the time.
// A timer turn costs about 15 ms on Windows (a timer is not shorter than the tick of the system), too much to pay before every one of
// thirty small requests. So the turn depends on the heap: below `thresholdBytes` the turn is short (no timer), above it the timer
// turn gives the collector time. The heap is read from the host (`process.memoryUsage()` in a worker of Node, `performance.memory`
// in a browser); where it cannot be read, the turn is short. Nothing here forces a collection.

const MIB = 1024 * 1024;

/**
 * Heap (JavaScript heap plus array buffers) above which the timer turn is taken. Measured on the whole stack with 450,000 words
 * (readings of all forms loaded, about 55 MiB after indexing): thresholds from 100 to 140 MiB all kept the peak of everything-at-once
 * at 141 to 144 MiB with M2-T; 80 MiB cost 40 ms more per figures update, 150 MiB and more let single runs reach 152 MiB. 120 MiB is
 * the middle of that range; the figures update of 30 small requests stays below it and pays no timer.
 */
export const HEAP_TIMER_TURN_BYTES = 120 * MIB;

/** Heap in use (JavaScript heap plus array buffers) in bytes, or null where the host does not say. */
export function readHostHeapBytes() {
  const host = globalThis.process;
  if (typeof host?.memoryUsage === 'function') {
    const { heapUsed, arrayBuffers = 0 } = host.memoryUsage();
    return heapUsed + arrayBuffers;
  }
  const used = globalThis.performance?.memory?.usedJSHeapSize;
  return typeof used === 'number' ? used : null;
}

/** One turn of the event loop that is as short as the host allows (no timer where there is a better way). */
export function shortEventLoopTurn() {
  if (typeof setImmediate === 'function') return new Promise((resolve) => setImmediate(resolve));
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @param {{timerTurn:()=>Promise<void>, shortTurn?:()=>Promise<void>, readHeapBytes?:()=>(number|null), thresholdBytes?:number}} options
 * @returns {() => Promise<void>} waits before a heavy request starts
 */
export function createHeavyTurn({
  timerTurn,
  shortTurn = shortEventLoopTurn,
  readHeapBytes = readHostHeapBytes,
  thresholdBytes = HEAP_TIMER_TURN_BYTES,
}) {
  return async () => {
    const heap = readHeapBytes();
    if (heap !== null && heap > thresholdBytes) await timerTurn();
    else await shortTurn();
  };
}
