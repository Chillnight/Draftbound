// Clauses for the style figures (package M2-K). A clause here is a run of words of one sentence with no punctuation and no line
// break between two of them: the flag `BREAK_BEFORE` of the token index marks the first word after punctuation, a quotation
// mark, a dash, a bracket or a line break. This is a deliberately cautious approximation of the clause of the grammar: a
// comma inside a clause (an apposition, an enumeration) cuts it in two, so a construct that stretches over a comma is missed
// (recall), but two clauses are never taken for one (precision). The kernel delivers clause boundaries as well, but the
// analysis does not carry them; a figure that needs them exactly would ask for that capability (see the report of M2-K).

import { breaksBefore } from '../token-index.mjs';

/** Calls `visit(first, last)` for each clause among the words [lo, hi) of an index (both ends inclusive). */
export function forEachClause(index, lo, hi, visit) {
  if (hi <= lo) return;
  let from = lo;
  for (let i = lo + 1; i <= hi; i++) {
    if (i === hi || breaksBefore(index.flags[i])) {
      visit(from, i - 1);
      from = i;
    }
  }
}

/** First word of the clause that holds word `i`. */
export function clauseStartOf(index, i) {
  let at = i;
  while (at > 0 && !breaksBefore(index.flags[at])) at--;
  return at;
}

/** Last word of the clause that holds word `i`. */
export function clauseEndOf(index, i) {
  let at = i;
  while (at + 1 < index.count && !breaksBefore(index.flags[at + 1])) at++;
  return at;
}
