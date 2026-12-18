const SAFE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,47}$/;
const SAFE_ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** Return only stable error identifiers; exception messages may contain text from the request. */
export function languageFailureDetails(error, operation) {
  const operationCode = operation === 'check' ? 'LANGUAGE_CHECK_FAILED' : 'LANGUAGE_REQUEST_FAILED';
  const candidateCode = error && typeof error === 'object' ? error.code : undefined;
  const candidateName = error && typeof error === 'object' ? error.name : undefined;
  return Object.freeze({
    code: typeof candidateCode === 'string' && SAFE_CODE_PATTERN.test(candidateCode) ? candidateCode : operationCode,
    causeName:
      typeof candidateName === 'string' && SAFE_ERROR_NAME_PATTERN.test(candidateName) ? candidateName : 'Error',
  });
}
