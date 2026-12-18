const key = (state) => JSON.stringify(state);
export class WorkspaceHistory {
  constructor(limit = 100) {
    this.limit = limit;
    this.entries = [];
    this.index = -1;
  }
  reset(state) {
    this.entries = [structuredClone(state)];
    this.index = 0;
  }
  record(state) {
    if (this.index >= 0 && key(this.entries[this.index]) === key(state)) return;
    this.entries.splice(this.index + 1);
    this.entries.push(structuredClone(state));
    if (this.entries.length > this.limit) this.entries.shift();
    this.index = this.entries.length - 1;
  }
  get canBack() {
    return this.index > 0;
  }
  get canForward() {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }
  back() {
    return this.canBack ? structuredClone(this.entries[--this.index]) : undefined;
  }
  forward() {
    return this.canForward ? structuredClone(this.entries[++this.index]) : undefined;
  }
}
