// W7-GrammatikEngine: supplementary spelling run of the spelling provider (GENRE and SP-FA).
// Some rules release a finding only if a derived full form is a valid word (a stretched word shortened, the parts of a compound).
// The derived forms are checked by the same spelling adapter in a separate run. This module decides which of them count as valid.
// Pure file: no input or output, no Node APIs.
//
// Contract of checkSupplementaryWords(words, { check, signal, maxBatchSize, maxWordUnits }):
//   - words:        the derived forms to check. Compared exactly, never case folded (a lower case form must not decide for the capitalised form).
//   - check(batch): calls the adapter for one batch and resolves to its answer.
//   - Returns { valid: Set<string>, failed: boolean }. `valid` holds only words that the adapter really checked and did not report.
//   - Nothing is released for a batch whose answer is unavailable (`status: 'unavailable'`), unchecked (`checked: false`), partial (`partial: true`),
//     without a word list, with skipped long words (the adapter names only their count), or that threw. The caller keeps its original finding.
//   - Words longer than maxWordUnits cannot be checked and count as a failure.
//   - An abort (AbortError of the adapter or an aborted signal) is no failure: it is rethrown.

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const error = new Error('Language check cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

function reportedWords(result) {
  const items = Array.isArray(result) ? result : Array.isArray(result?.misspelled) ? result.misspelled : [];
  return new Set(
    items.map((item) => (typeof item === 'string' ? item : item?.word)).filter((value) => typeof value === 'string')
  );
}

function isCompleteAnswer(result) {
  const hasWordList = Array.isArray(result) || Array.isArray(result?.misspelled);
  const incomplete =
    result?.status === 'unavailable' ||
    result?.checked === false ||
    result?.partial === true ||
    (Number.isSafeInteger(result?.skippedLongWords) && result.skippedLongWords > 0);
  return hasWordList && !incomplete;
}

export async function checkSupplementaryWords(words, { check, signal = null, maxBatchSize, maxWordUnits }) {
  const valid = new Set();
  const unique = [...new Set(words)];
  const checkable = unique.filter((word) => word.length <= maxWordUnits);
  let failed = checkable.length < unique.length;
  for (let start = 0; start < checkable.length; start += maxBatchSize) {
    throwIfAborted(signal);
    const batch = checkable.slice(start, start + maxBatchSize);
    let result;
    try {
      result = await check(batch);
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throwIfAborted(signal);
      failed = true;
      continue;
    }
    throwIfAborted(signal);
    if (!isCompleteAnswer(result)) {
      failed = true;
      continue;
    }
    const reported = reportedWords(result);
    for (const word of batch) if (!reported.has(word)) valid.add(word);
  }
  return { valid, failed };
}
