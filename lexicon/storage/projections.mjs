// Bounded source-to-projection checks shared by import reuse and offline verification.

const SPECIAL_AFFIX_FLAGS = Object.freeze({
  FORBIDDENWORD: 'forbidden',
  NEEDAFFIX: 'requires_affix',
  ONLYINCOMPOUND: 'compound_only'
});
const METADATA_DIRECTIVES = new Set(['SET', 'FLAG', 'LANG', 'TRY', 'WORDCHARS', 'IGNORE']);
const DELEGATED_DIRECTIVES = new Set([
  'BREAK', 'CHECKSHARPS', 'CIRCUMFIX', 'COMPOUNDBEGIN', 'COMPOUNDEND', 'COMPOUNDMIDDLE',
  'COMPOUNDMIN', 'COMPOUNDPERMITFLAG', 'KEEPCASE', 'MAP', 'NOSUGGEST', 'REP'
]);
const KNOWN_AFFIX_DIRECTIVES = new Set([
  ...METADATA_DIRECTIVES, ...DELEGATED_DIRECTIVES, ...Object.keys(SPECIAL_AFFIX_FLAGS), 'PFX', 'SFX'
]);
const MAX_REPORTED_VIOLATIONS = 50;

function makeCollector() {
  let total = 0;
  const violations = [];
  return {
    add(table, sourceId, lineNumber, reason) {
      total += 1;
      if (violations.length < MAX_REPORTED_VIOLATIONS) {
        violations.push({ table, sourceId, lineNumber: lineNumber ?? null, reason });
      }
    },
    result(checkedDictionaryLines, checkedEntries, checkedAffixLines) {
      return {
        checkedDictionaryLines,
        checkedEntries,
        checkedAffixLines,
        violationCount: total,
        violations,
        ok: total === 0
      };
    }
  };
}

function decodeLatin1(bytes) {
  return Buffer.from(bytes).toString('latin1');
}

function checkPhysicalLine(row, expectedLineNumber) {
  const rawBytes = Buffer.from(row.rawLineBytes);
  const endingBytes = Buffer.from(row.lineEndingBytes);
  const validEnding = endingBytes.length === 0
    || endingBytes.equals(Buffer.from([0x0a]))
    || endingBytes.equals(Buffer.from([0x0d, 0x0a]));
  return {
    text: row.rawLineText,
    valid: row.lineNumber === expectedLineNumber
      && !rawBytes.includes(0x0a)
      && validEnding
      && decodeLatin1(rawBytes) === row.rawLineText,
    unterminated: endingBytes.length === 0
  };
}

export function parseDictionaryEntryToken(token) {
  let slashIndex = -1;
  for (let index = 0; index < token.length; index += 1) {
    if (token[index] !== '/') continue;
    let backslashes = 0;
    for (let previous = index - 1; previous >= 0 && token[previous] === '\\'; previous -= 1) backslashes += 1;
    if (backslashes % 2 === 0) {
      slashIndex = index;
      break;
    }
  }
  if (slashIndex < 0) return { rawBaseToken: token, baseText: token.replace(/\\\//gu, '/'), flags: '' };
  const rawBaseToken = token.slice(0, slashIndex);
  return {
    rawBaseToken,
    baseText: rawBaseToken.replace(/\\\//gu, '/'),
    flags: token.slice(slashIndex + 1)
  };
}

function getHandling(name) {
  if (Object.hasOwn(SPECIAL_AFFIX_FLAGS, name)) return 'recognized_special_flag';
  if (METADATA_DIRECTIVES.has(name)) return 'recognized_metadata';
  if (DELEGATED_DIRECTIVES.has(name)) return 'preserved_delegated_hunspell';
  return null;
}

function compareStoredRow(collector, table, sourceId, lineNumber, stored, expected, fields) {
  if (!stored) {
    collector.add(table, sourceId, lineNumber, 'missing projection row');
    return false;
  }
  let matches = true;
  for (const [storedKey, expectedKey] of fields) {
    if (stored[storedKey] !== expected[expectedKey]) matches = false;
  }
  if (!matches) collector.add(table, sourceId, lineNumber, 'stored fields disagree with raw source projection');
  return matches;
}

function verifyAffixFile(db, file, collector) {
  const lineQuery = db.prepare(`
    SELECT line_number AS lineNumber, raw_line_bytes AS rawLineBytes, line_ending_bytes AS lineEndingBytes,
      raw_line_text AS rawLineText, line_kind AS lineKind, directive_name AS directiveName,
      semantic_handling AS semanticHandling
    FROM affix_lines WHERE file_id = ? ORDER BY line_number
  `);
  const directiveQuery = db.prepare(`
    SELECT line_number AS lineNumber, directive_name AS directiveName, raw_arguments AS rawArguments,
      semantic_handling AS semanticHandling
    FROM affix_directives WHERE file_id = ?
  `);
  const classQuery = db.prepare(`
    SELECT class_id AS classId, declaration_line_number AS lineNumber, directive, flag,
      cross_product AS crossProduct, declared_rule_count AS declaredRuleCount,
      observed_rule_count AS observedRuleCount
    FROM affix_classes WHERE file_id = ?
  `);
  const ruleAtLineQuery = db.prepare(`
    SELECT rule_id AS ruleId, class_id AS classId, rule_order AS ruleOrder,
      remove_text AS removeText, add_text AS addText, condition_text AS conditionText,
      raw_rule_text AS rawRuleText
    FROM affix_rules WHERE file_id = ? AND line_number = ?
  `);
  const sourceInfo = db.prepare(`
    SELECT flag_mode AS flagMode, encoding, physical_line_count AS physicalLineCount
    FROM source_files WHERE file_id = ?
  `).get(file.fileId);
  const directives = new Map(directiveQuery.all(file.fileId).map((row) => [row.lineNumber, row]));
  const classes = classQuery.all(file.fileId);
  const classesByLine = new Map(classes.map((row) => [row.lineNumber, row]));
  const classesByKey = new Map();
  const observedByClass = new Map();
  const expectedSpecials = [];
  let lineNumber = 0;
  let expectedDirectiveCount = 0;
  let expectedClassCount = 0;
  let expectedRuleCount = 0;
  let setCount = 0;
  let setEncoding = null;
  let flagMode = 'char';
  let unterminatedLineSeen = false;

  for (const row of lineQuery.iterate(file.fileId)) {
    lineNumber += 1;
    const physical = checkPhysicalLine(row, lineNumber);
    if (!physical.valid || unterminatedLineSeen) {
      collector.add('affix_lines', file.sourceId, row.lineNumber, 'raw text/line bytes or physical line sequence mismatch');
    }
    if (physical.unterminated) unterminatedLineSeen = true;
    const parseLine = row.rawLineText.replace(/^\uFEFF/u, '');
    const trimmed = parseLine.trim();
    if (!trimmed) {
      compareStoredRow(collector, 'affix_lines', file.sourceId, row.lineNumber, row, {
        lineKind: 'blank', directiveName: null, semanticHandling: 'recognized_metadata'
      }, [['lineKind', 'lineKind'], ['directiveName', 'directiveName'], ['semanticHandling', 'semanticHandling']]);
      continue;
    }
    if (trimmed.startsWith('#')) {
      compareStoredRow(collector, 'affix_lines', file.sourceId, row.lineNumber, row, {
        lineKind: 'comment', directiveName: null, semanticHandling: 'recognized_metadata'
      }, [['lineKind', 'lineKind'], ['directiveName', 'directiveName'], ['semanticHandling', 'semanticHandling']]);
      continue;
    }

    const [name, ...argumentParts] = trimmed.split(/\s+/u);
    if (!/^[A-Z][A-Z0-9_-]*$/u.test(name) || !KNOWN_AFFIX_DIRECTIVES.has(name)) {
      collector.add('affix_lines', file.sourceId, row.lineNumber, `unrecognized AFF construct ${name}`);
      continue;
    }
    const rawArguments = trimmed.slice(name.length).trimStart();
    if (name === 'PFX' || name === 'SFX') {
      if (/^[YN]$/u.test(argumentParts[1] ?? '') && /^\d+$/u.test(argumentParts[2] ?? '') && argumentParts.length === 3) {
        expectedClassCount += 1;
        const [flag, crossProduct, declaredText] = argumentParts;
        const key = `${name}\u0000${flag}`;
        const stored = classesByLine.get(row.lineNumber);
        const expected = {
          lineNumber: row.lineNumber,
          directive: name,
          flag,
          crossProduct,
          declaredRuleCount: Number(declaredText),
          observedRuleCount: 0
        };
        compareStoredRow(collector, 'affix_classes', file.sourceId, row.lineNumber, stored, expected, [
          ['lineNumber', 'lineNumber'], ['directive', 'directive'], ['flag', 'flag'],
          ['crossProduct', 'crossProduct'], ['declaredRuleCount', 'declaredRuleCount']
        ]);
        if ([...flag].length !== 1) collector.add('affix_classes', file.sourceId, row.lineNumber, 'character-flag mode requires a one-character class flag');
        if (classesByKey.has(key)) collector.add('affix_classes', file.sourceId, row.lineNumber, 'duplicate raw affix class');
        classesByKey.set(key, stored);
        if (stored) observedByClass.set(stored.classId, { count: 0, declared: expected.declaredRuleCount, lineNumber: row.lineNumber });
        compareStoredRow(collector, 'affix_lines', file.sourceId, row.lineNumber, row, {
          lineKind: 'directive', directiveName: name, semanticHandling: 'recognized_affix_storage'
        }, [['lineKind', 'lineKind'], ['directiveName', 'directiveName'], ['semanticHandling', 'semanticHandling']]);
      } else if (argumentParts.length === 4) {
        expectedRuleCount += 1;
        const [flag, removeText, addText, conditionText] = argumentParts;
        const key = `${name}\u0000${flag}`;
        const storedClass = classesByKey.get(key);
        if (!storedClass) collector.add('affix_rules', file.sourceId, row.lineNumber, 'rule has no preceding raw class declaration');
        const state = storedClass ? observedByClass.get(storedClass.classId) : null;
        const ruleOrder = state ? ++state.count : null;
        const rule = ruleAtLineQuery.get(file.fileId, row.lineNumber);
        compareStoredRow(collector, 'affix_rules', file.sourceId, row.lineNumber, rule, {
          classId: storedClass?.classId ?? null,
          ruleOrder,
          removeText,
          addText,
          conditionText,
          rawRuleText: trimmed
        }, [
          ['classId', 'classId'], ['ruleOrder', 'ruleOrder'], ['removeText', 'removeText'],
          ['addText', 'addText'], ['conditionText', 'conditionText'], ['rawRuleText', 'rawRuleText']
        ]);
        compareStoredRow(collector, 'affix_lines', file.sourceId, row.lineNumber, row, {
          lineKind: 'rule', directiveName: name, semanticHandling: 'recognized_affix_storage'
        }, [['lineKind', 'lineKind'], ['directiveName', 'directiveName'], ['semanticHandling', 'semanticHandling']]);
      } else {
        collector.add('affix_lines', file.sourceId, row.lineNumber, `malformed ${name} class or rule`);
      }
      continue;
    }

    const semanticHandling = getHandling(name);
    if (!semanticHandling) {
      collector.add('affix_lines', file.sourceId, row.lineNumber, `unsupported AFF directive ${name}`);
      continue;
    }
    expectedDirectiveCount += 1;
    const storedDirective = directives.get(row.lineNumber);
    compareStoredRow(collector, 'affix_directives', file.sourceId, row.lineNumber, storedDirective, {
      directiveName: name,
      rawArguments,
      semanticHandling
    }, [
      ['directiveName', 'directiveName'], ['rawArguments', 'rawArguments'], ['semanticHandling', 'semanticHandling']
    ]);
    compareStoredRow(collector, 'affix_lines', file.sourceId, row.lineNumber, row, {
      lineKind: 'directive', directiveName: name, semanticHandling
    }, [['lineKind', 'lineKind'], ['directiveName', 'directiveName'], ['semanticHandling', 'semanticHandling']]);
    if (name === 'SET') {
      setCount += 1;
      setEncoding = rawArguments.toUpperCase();
      if (setEncoding !== 'ISO8859-1') collector.add('affix_lines', file.sourceId, row.lineNumber, 'unsupported SET encoding');
    } else if (name === 'FLAG') {
      flagMode = rawArguments.toLowerCase();
      if (flagMode !== 'char') collector.add('affix_lines', file.sourceId, row.lineNumber, 'unsupported FLAG mode');
    } else if (Object.hasOwn(SPECIAL_AFFIX_FLAGS, name)) {
      const flag = [...rawArguments];
      if (flag.length !== 1) collector.add('special_affix_flags', file.sourceId, row.lineNumber, 'special directive must declare one character flag');
      else expectedSpecials.push({ name, flag: rawArguments, lineNumber: row.lineNumber, applicability: SPECIAL_AFFIX_FLAGS[name] });
    }
  }

  if (setCount !== 1 || setEncoding !== 'ISO8859-1') collector.add('source_files', file.sourceId, null, 'AFF encoding declaration is missing or ambiguous');
  if (flagMode !== 'char' || sourceInfo?.flagMode !== 'char') collector.add('source_files', file.sourceId, null, 'AFF character flag mode is missing or inconsistent');
  if (sourceInfo?.encoding !== 'ISO8859-1') collector.add('source_files', file.sourceId, null, 'AFF source encoding metadata mismatch');
  if (lineNumber !== sourceInfo?.physicalLineCount) collector.add('source_files', file.sourceId, null, 'AFF physical-line count differs from raw projection');
  if (classes.length !== expectedClassCount) collector.add('affix_classes', file.sourceId, null, 'stored AFF class count differs from raw declarations');
  if (directives.size !== expectedDirectiveCount) collector.add('affix_directives', file.sourceId, null, 'stored AFF directive count differs from raw directives');
  const storedRuleCount = db.prepare('SELECT COUNT(*) AS count FROM affix_rules WHERE file_id = ?').get(file.fileId).count;
  if (storedRuleCount !== expectedRuleCount) collector.add('affix_rules', file.sourceId, null, 'stored AFF rule count differs from raw rules');
  for (const [classId, state] of observedByClass) {
    const stored = classes.find((item) => item.classId === classId);
    if (state.count !== state.declared || stored?.observedRuleCount !== state.count) {
      collector.add('affix_classes', file.sourceId, state.lineNumber, 'declared, raw, and stored affix rule counts differ');
    }
  }

  const storedSpecials = db.prepare(`
    SELECT directive_name AS name, flag, affix_line_number AS lineNumber, applicability
    FROM special_affix_flags WHERE source_id = ?
  `).all(file.sourceId);
  const specialKey = (item) => `${item.name}\u0000${item.flag}\u0000${item.lineNumber}\u0000${item.applicability}`;
  const expectedSpecialSet = new Set(expectedSpecials.map(specialKey));
  const storedSpecialSet = new Set(storedSpecials.map(specialKey));
  if (expectedSpecialSet.size !== expectedSpecials.length || expectedSpecialSet.size !== storedSpecialSet.size
    || [...expectedSpecialSet].some((item) => !storedSpecialSet.has(item))) {
    collector.add('special_affix_flags', file.sourceId, null, 'special-flag applicability table disagrees with raw AFF directives');
  }
  const byFlag = new Map();
  for (const special of expectedSpecials) {
    const previous = byFlag.get(special.flag);
    if (previous && previous.name !== special.name) {
      collector.add('special_affix_flags', file.sourceId, special.lineNumber, 'one character flag has ambiguous special applicability');
    } else byFlag.set(special.flag, special);
  }
  return { lineCount: lineNumber, specialByFlag: byFlag };
}

function verifyDictionaryFile(db, file, specialByFlag, collector) {
  const sourceInfo = db.prepare(`
    SELECT s.region, f.encoding, f.declared_entry_count AS declaredEntryCount,
      f.entry_line_count AS entryLineCount, f.physical_line_count AS physicalLineCount
    FROM source_files f JOIN sources s ON s.source_id = f.source_id WHERE f.file_id = ?
  `).get(file.fileId);
  const lines = db.prepare(`
    SELECT l.line_number AS lineNumber, l.raw_line_bytes AS rawLineBytes,
      l.line_ending_bytes AS lineEndingBytes, l.raw_line_text AS rawLineText, l.line_kind AS lineKind,
      e.entry_id AS entryId, e.raw_entry_token AS rawEntryToken, e.raw_base_token AS rawBaseToken,
      e.base_text AS baseText, e.base_nfc AS baseNfc, e.raw_flag_signature AS rawFlagSignature,
      e.trailing_data AS trailingData, e.forbidden_word AS forbiddenWord, e.needs_affix AS needsAffix,
      e.only_in_compound AS onlyInCompound, e.direct_entry_eligible AS directEntryEligible
    FROM dictionary_lines l LEFT JOIN dictionary_entries e
      ON e.file_id = l.file_id AND e.line_number = l.line_number
    WHERE l.file_id = ? ORDER BY l.line_number
  `);
  const flagsByEntry = db.prepare(`
    SELECT flag_position AS flagPosition, flag, special_directive AS specialDirective
    FROM dictionary_entry_flags WHERE entry_id = ? ORDER BY flag_position
  `);
  let foundHeader = false;
  let declaredEntryCount = null;
  let entryCount = 0;
  let lineCount = 0;
  let unterminatedLineSeen = false;
  for (const row of lines.iterate(file.fileId)) {
    lineCount += 1;
    const physical = checkPhysicalLine(row, lineCount);
    if (!physical.valid || unterminatedLineSeen) collector.add('dictionary_lines', file.sourceId, row.lineNumber, 'raw text/line bytes or physical line sequence mismatch');
    if (physical.unterminated) unterminatedLineSeen = true;
    const parseLine = row.rawLineText.replace(/^\uFEFF/u, '');
    const leadingTrimmed = parseLine.trimStart();
    const trimmed = parseLine.trim();
    let expectedKind;
    if (!trimmed) expectedKind = 'blank';
    else if (trimmed.startsWith('#')) expectedKind = 'comment';
    else if (!foundHeader) {
      if (!/^\d+$/u.test(trimmed)) {
        collector.add('dictionary_lines', file.sourceId, row.lineNumber, 'first noncomment DIC line is not a numeric count header');
        expectedKind = 'unparsed';
      } else {
        declaredEntryCount = Number(trimmed);
        foundHeader = true;
        expectedKind = 'header';
      }
    } else expectedKind = 'entry';
    if (row.lineKind !== expectedKind) collector.add('dictionary_lines', file.sourceId, row.lineNumber, 'line kind disagrees with raw DIC text');

    if (expectedKind !== 'entry') {
      if (row.entryId !== null) collector.add('dictionary_entries', file.sourceId, row.lineNumber, 'entry projection exists for a nonentry source line');
      continue;
    }

    entryCount += 1;
    const token = leadingTrimmed.split(/[\t\s]/u, 1)[0];
    const entry = parseDictionaryEntryToken(token);
    const trailingData = leadingTrimmed.slice(token.length);
    const flags = [...entry.flags];
    const forbiddenWord = flags.some((flag) => specialByFlag.get(flag)?.applicability === 'forbidden');
    const needsAffix = flags.some((flag) => specialByFlag.get(flag)?.applicability === 'requires_affix');
    const onlyInCompound = flags.some((flag) => specialByFlag.get(flag)?.applicability === 'compound_only');
    const expected = {
      rawEntryToken: token,
      rawBaseToken: entry.rawBaseToken,
      baseText: entry.baseText,
      baseNfc: entry.baseText.normalize('NFC'),
      rawFlagSignature: entry.flags,
      trailingData,
      forbiddenWord: Number(forbiddenWord),
      needsAffix: Number(needsAffix),
      onlyInCompound: Number(onlyInCompound),
      directEntryEligible: Number(!forbiddenWord && !needsAffix && !onlyInCompound)
    };
    const matched = compareStoredRow(collector, 'dictionary_entries', file.sourceId, row.lineNumber, row, expected, [
      ['rawEntryToken', 'rawEntryToken'], ['rawBaseToken', 'rawBaseToken'], ['baseText', 'baseText'],
      ['baseNfc', 'baseNfc'], ['rawFlagSignature', 'rawFlagSignature'], ['trailingData', 'trailingData'],
      ['forbiddenWord', 'forbiddenWord'], ['needsAffix', 'needsAffix'], ['onlyInCompound', 'onlyInCompound'],
      ['directEntryEligible', 'directEntryEligible']
    ]);
    if (!row.entryId) continue;
    if (!matched) { /* continue to verify every independent flag projection */ }
    const storedFlags = flagsByEntry.iterate(row.entryId);
    let flagIndex = 0;
    for (const storedFlag of storedFlags) {
      const expectedFlag = flags[flagIndex];
      const expectedSpecial = expectedFlag === undefined ? null : specialByFlag.get(expectedFlag)?.name ?? null;
      if (expectedFlag === undefined || storedFlag.flagPosition !== flagIndex
        || storedFlag.flag !== expectedFlag || storedFlag.specialDirective !== expectedSpecial) {
        collector.add('dictionary_entry_flags', file.sourceId, row.lineNumber, 'ordered flag evidence disagrees with raw token/AFF applicability');
      }
      flagIndex += 1;
    }
    if (flagIndex !== flags.length) collector.add('dictionary_entry_flags', file.sourceId, row.lineNumber, 'flag evidence count disagrees with raw token');
  }
  if (!foundHeader || declaredEntryCount !== sourceInfo.declaredEntryCount) {
    collector.add('source_files', file.sourceId, null, 'DIC declared count differs from its raw header');
  }
  if (entryCount !== sourceInfo.entryLineCount) collector.add('source_files', file.sourceId, null, 'DIC entry-line count differs from parsed source');
  if (lineCount !== sourceInfo.physicalLineCount) collector.add('source_files', file.sourceId, null, 'DIC physical-line count differs from raw projection');
  if (sourceInfo.encoding !== 'ISO8859-1') collector.add('source_files', file.sourceId, null, 'DIC source encoding metadata mismatch');
  return { lineCount, entryCount };
}

/** Verify the parser projections without loading the vocabulary into memory. */
export function verifySourceProjections(db) {
  const collector = makeCollector();
  const files = db.prepare(`
    SELECT file_id AS fileId, source_id AS sourceId, kind
    FROM source_files ORDER BY source_id, kind
  `).all();
  let checkedDictionaryLines = 0;
  let checkedEntries = 0;
  let checkedAffixLines = 0;
  const affixBySource = new Map();
  for (const file of files) {
    if (file.kind !== 'aff') continue;
    const result = verifyAffixFile(db, file, collector);
    checkedAffixLines += result.lineCount;
    affixBySource.set(file.sourceId, result.specialByFlag);
  }
  for (const file of files) {
    if (file.kind !== 'dic') continue;
    const result = verifyDictionaryFile(db, file, affixBySource.get(file.sourceId) ?? new Map(), collector);
    checkedDictionaryLines += result.lineCount;
    checkedEntries += result.entryCount;
  }
  return collector.result(checkedDictionaryLines, checkedEntries, checkedAffixLines);
}
