// Cooperative slicing. A long run works in fixed units (words, not wall-clock time, so results never depend on
// speed), hands control back to the event loop after each slice and then checks whether it was cancelled. A
// message with a newer epoch can therefore reach the worker while a run is in progress (architecture 7.1).

export const DEFAULT_SLICE_WORDS = 50_000;

export class SliceCancelled extends Error {
  constructor() {
    super('E_ANALYSIS_CANCELLED');
    this.name = 'SliceCancelled';
    this.code = 'E_ANALYSIS_CANCELLED';
  }
}

export const macrotaskYield = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * @template T
 * @param {(budget:number)=>{done:boolean, value?:T, units?:number}} step one slice of at most `budget` units
 * @param {{budget?:number, isCancelled?:()=>boolean, yieldFn?:()=>Promise<void>, onSlice?:(result:object)=>void}} [options]
 * @returns {Promise<T>}
 */
export async function runSliced(
  step,
  { budget = DEFAULT_SLICE_WORDS, isCancelled = () => false, yieldFn = macrotaskYield, onSlice } = {}
) {
  for (;;) {
    if (isCancelled()) throw new SliceCancelled();
    const result = step(budget);
    onSlice?.(result);
    if (result.done) return result.value;
    await yieldFn();
  }
}
