// W7-BackupRecovery: pure formatting for the storage overview and settings (Original §7, R-71, R-72).
// Units are decimal (1 MB = 1 000 000 bytes, 1 GB = 1 000 000 000 bytes). Rounding is half-up in exact BigInt
// arithmetic; the number of decimals and the unit are chosen after rounding. No DOM and no Node APIs.

// W7-BackupRecovery: working proposal for the colour stages (Original §7); upper bounds in bytes, the last stage is open.
export const COLOR_BANDS = Object.freeze([100e6, 500e6, 1e9, 5e9]);
// W7-BackupRecovery: stage names in ascending order; the last name covers everything from the last bound on.
export const COLOR_BAND_NAMES = Object.freeze(['calm', 'yellow', 'orange', 'red', 'darkred']);
// W7-BackupRecovery: legend labels per stage (R-72); shown as text next to every colour.
export const COLOR_BAND_LABELS = Object.freeze({
  calm: Object.freeze({ de: '< 100 MB', en: '< 100 MB' }),
  yellow: Object.freeze({ de: '100–500 MB', en: '100–500 MB' }),
  orange: Object.freeze({ de: '500 MB–1 GB', en: '500 MB–1 GB' }),
  red: Object.freeze({ de: '1–5 GB', en: '1–5 GB' }),
  darkred: Object.freeze({ de: 'ab 5 GB', en: '5 GB and above' }),
});
// W7-BackupRecovery: legend sentence required by R-72 (the stages describe an amount only).
export const STAGE_NOTE = Object.freeze({
  de: 'Die Stufen beschreiben nur die Menge, keine Grenze und keinen freien Plattenplatz.',
  en: 'The levels only describe the amount, not a limit or free disk space.',
});

const MB_UNIT = 1000000n,
  GB_UNIT = 1000000000n;
const normLang = (language) => (language === 'en' ? 'en' : 'de');
// W7-BackupRecovery: invalid input is a contract violation; it must never turn into an invented 0.
function toBytesBig(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0)
    throw new TypeError('W7-BackupRecovery: bytes must be a non-negative safe integer.');
  return BigInt(bytes);
}
// Half-up division of non-negative BigInt values (exact, no floating point).
const roundDiv = (value, unit) => (value + unit / 2n) / unit;
// Fixed-point text for an integer `scaled` that carries `decimals` digits after the separator.
function fixedText(scaled, decimals, lang) {
  if (decimals === 0) return scaled.toString();
  const base = 10n ** BigInt(decimals),
    separator = lang === 'en' ? '.' : ',';
  return `${scaled / base}${separator}${(scaled % base).toString().padStart(decimals, '0')}`;
}

// W7-BackupRecovery: R-71 units. 0 -> "0 MB"; 0 < n < 50 000 -> "< 0,1 MB"; MB with one decimal below 10 MB,
// otherwise whole MB; a rounded value of at least 1000 MB switches to GB (two decimals below 10 GB, one below 100 GB).
export function formatBytes(bytes, language) {
  const value = toBytesBig(bytes),
    lang = normLang(language);
  if (value === 0n) return '0 MB';
  if (value < 50000n) return lang === 'en' ? '< 0.1 MB' : '< 0,1 MB';
  const tenthsMb = roundDiv(value, 100000n);
  if (tenthsMb < 100n) return `${fixedText(tenthsMb, 1, lang)} MB`;
  const wholeMb = roundDiv(value, MB_UNIT);
  if (wholeMb < 1000n) return `${wholeMb} MB`;
  const hundredthsGb = roundDiv(value, 10000000n);
  if (hundredthsGb < 1000n) return `${fixedText(hundredthsGb, 2, lang)} GB`;
  const tenthsGb = roundDiv(value, 100000000n);
  if (tenthsGb < 1000n) return `${fixedText(tenthsGb, 1, lang)} GB`;
  return `${roundDiv(value, GB_UNIT)} GB`;
}

// W7-BackupRecovery: R-72 colour stage for the exact byte count (strictly below each bound -> lower stage).
export function colorBand(bytes) {
  const value = toBytesBig(bytes);
  const index = COLOR_BANDS.findIndex((limit) => value < limit);
  const band = COLOR_BAND_NAMES[index === -1 ? COLOR_BAND_NAMES.length - 1 : index];
  return { band, label: { ...COLOR_BAND_LABELS[band] } };
}

// W7-BackupRecovery: local time for displayed timestamps; "today" wording when the timestamp is on the same local day as `now`.
export function formatMoment(iso, now, language) {
  const date = typeof iso === 'string' ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  const lang = normLang(language),
    pad = (value) => String(value).padStart(2, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    current = new Date(now);
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    dmy = `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  if (lang === 'en') return sameDay ? `today at ${clock}` : `on ${ymd} at ${clock}`;
  return sameDay ? `am heute um ${clock}` : `am ${dmy} um ${clock}`;
}

// W7-BackupRecovery: a last known value is usable only with both a byte count and a valid timestamp (R-71).
function lastKnownPhrase(area, lang, now) {
  const time = typeof area.lastKnownAt === 'string' ? Date.parse(area.lastKnownAt) : NaN;
  if (!Number.isSafeInteger(area.lastKnownBytes) || area.lastKnownBytes < 0 || !Number.isFinite(time)) return null;
  return `${formatBytes(area.lastKnownBytes, lang)} ${formatMoment(area.lastKnownAt, now, lang)}`;
}

// W7-BackupRecovery: state texts of section 6 (R-71). Returns { text, state, detail }; detail is an optional secondary line.
export function formatAreaValue(areaValue, language, now = Date.now()) {
  if (!areaValue || typeof areaValue !== 'object') throw new TypeError('W7-BackupRecovery: area value missing.');
  const lang = normLang(language),
    en = lang === 'en',
    state = areaValue.state;
  switch (state) {
    case 'ok': {
      const logical =
        Number.isSafeInteger(areaValue.logicalBytes) && areaValue.logicalBytes >= 0
          ? `${en ? 'Content (uncompressed): ' : 'Inhalt (unkomprimiert): '}${formatBytes(areaValue.logicalBytes, lang)}`
          : null;
      return { text: formatBytes(areaValue.bytes, lang), state, detail: logical };
    }
    case 'missing':
      return { text: en ? 'Folder missing' : 'Ordner fehlt', state, detail: null };
    case 'unreachable': {
      const last = lastKnownPhrase(areaValue, lang, now);
      const text = last
        ? en
          ? `Unavailable – last ${last}`
          : `Nicht erreichbar – zuletzt ${last}`
        : en
          ? 'Unavailable – no measurement yet'
          : 'Nicht erreichbar – noch kein Messwert';
      return { text, state, detail: null };
    }
    case 'measuring': {
      const base = en ? 'Measuring …' : 'Wird gemessen …',
        last = lastKnownPhrase(areaValue, lang, now);
      return { text: last ? `${base} – ${en ? 'last' : 'zuletzt'} ${last}` : base, state, detail: null };
    }
    case 'disabled':
      return { text: en ? 'Off' : 'Aus', state, detail: null };
    default:
      throw new TypeError('W7-BackupRecovery: unknown area state.');
  }
}

// W7-BackupRecovery: error codes from SCHNITTSTELLEN §1 as text. The UI shows only this text and the code, never raw messages (they may contain paths).
const ERROR_TEXT = Object.freeze({
  E_STORAGE_INVALID_INPUT: ['Die Eingabe ist ungültig.', 'The input is invalid.'],
  E_STORAGE_NOT_FOUND: ['Der Eintrag wurde nicht gefunden.', 'The item was not found.'],
  E_STORAGE_CONFLICT: [
    'Der Vorgang passt nicht mehr zum aktuellen Stand. Bitte wiederhole ihn.',
    'The action no longer matches the current state. Please try again.',
  ],
  E_STORAGE_CORRUPT: ['Die Daten sind beschädigt.', 'The data is damaged.'],
  E_STORAGE_UNSUPPORTED_VERSION: [
    'Dieses Format wird von dieser Version nicht unterstützt.',
    'This format is not supported by this version.',
  ],
  E_STORAGE_LIMIT: ['Eine dokumentierte Grenze wurde überschritten.', 'A documented limit was exceeded.'],
  E_STORAGE_NO_SPACE: ['Auf dem Ziel ist nicht genug Platz frei.', 'The target does not have enough free space.'],
  E_STORAGE_PERMISSION: [
    'Der Ordner ist nicht beschreibbar (Rechte fehlen).',
    'The folder is not writable (permission denied).',
  ],
  E_STORAGE_UNAVAILABLE: ['Der Ordner ist nicht erreichbar.', 'The folder is not reachable.'],
  E_STORAGE_BUSY: ['Ein anderer Vorgang läuft bereits.', 'Another operation is already running.'],
  E_STORAGE_CANCELLED: ['Der Vorgang wurde abgebrochen.', 'The operation was cancelled.'],
  E_STORAGE_TIMEOUT: ['Der Vorgang macht keinen Fortschritt mehr.', 'The operation stopped making progress.'],
  E_STORAGE_UNSAFE_PATH: [
    'Dieser Ordner kann nicht verwendet werden. Ordner im Systemtemp-Verzeichnis, im Installationsordner oder über Verknüpfungen (Links, Junctions) sind nicht zulässig.',
    'This folder cannot be used. Folders in the system temp directory, inside the installation folder, or reached through links (symbolic links, junctions) are not allowed.',
  ],
  E_STORAGE_SAME_TARGET: [
    'Dieser Ordner ist derselbe wie das Hauptziel oder liegt darin bzw. enthält es. Eine zweite Kopie braucht einen eigenen, getrennten Ordner. Ein anderer Ordner auf demselben Laufwerk ist erlaubt.',
    'This folder is the same as the main target or is nested with it. A second copy needs its own separate folder. Another folder on the same drive is allowed.',
  ],
  E_STORAGE_INCOMPLETE: ['Der Vorgang ist unvollständig.', 'The operation is incomplete.'],
});
export function storageErrorText(code, language) {
  const entry = ERROR_TEXT[code];
  if (!entry) return normLang(language) === 'en' ? 'The operation failed.' : 'Der Vorgang ist fehlgeschlagen.';
  return normLang(language) === 'en' ? entry[1] : entry[0];
}

// W7-BackupRecovery: the storage error code of a thrown error (`code` field, or the code inside a serialized IPC message).
export function errorCodeOf(error) {
  if (typeof error?.code === 'string' && /^E_STORAGE_[A-Z_]+$/.test(error.code)) return error.code;
  const match = /E_STORAGE_[A-Z_]+/.exec(typeof error?.message === 'string' ? error.message : '');
  return match ? match[0] : null;
}

// W7-BackupRecovery: step names of a location migration (DATENVERTRAG §10); unknown names are shown as they are.
const PHASE_TEXT = Object.freeze({
  plan: ['Planen', 'Planning'],
  copy: ['Kopieren', 'Copying'],
  verify: ['Prüfen', 'Verifying'],
  commit: ['Konfiguration übernehmen', 'Applying configuration'],
  clean: ['Alte Dateien entfernen', 'Removing old files'],
});
export function storagePhaseText(phase, language) {
  const entry = PHASE_TEXT[phase];
  if (!entry) return typeof phase === 'string' && phase ? phase : '';
  return normLang(language) === 'en' ? entry[1] : entry[0];
}

// W7-BackupRecovery: texts of the closed list of move conflict codes (SCHNITTSTELLEN §14a). Other codes get no text here.
const CONFLICT_TEXT = Object.freeze({
  'target-not-empty': Object.freeze(['Der Zielordner ist nicht leer.', 'The target folder is not empty.']),
  'name-collision': Object.freeze([
    'Am Ziel liegt schon eine Datei mit gleichem Namen.',
    'A file with the same name already exists at the target.',
  ]),
  overlap: Object.freeze([
    'Quelle und Ziel überschneiden sich: Einer liegt im anderen.',
    'Source and target overlap: one is inside the other.',
  ]),
  'no-space': Object.freeze(['Am Ziel ist nicht genug Platz frei.', 'The target does not have enough free space.']),
  permission: Object.freeze(['Am Ziel fehlen die Schreibrechte.', 'The target is not writable (permission denied).']),
  'unsafe-path': Object.freeze([
    'Dieser Ordner kann nicht verwendet werden (Systemtemp, Installationsordner oder Verknüpfung).',
    'This folder cannot be used (system temp, installation folder or link).',
  ]),
  'same-target': Object.freeze([
    'Das Ziel ist derselbe Ordner wie der andere Speicherort.',
    'The target is the same folder as the other storage location.',
  ]),
  'open-migration': Object.freeze([
    'Ein anderer Umzug ist noch offen. Schließe ihn zuerst ab.',
    'Another move is still open. Finish it first.',
  ]),
});
// W7-BackupRecovery: text of one conflict code, or null when the code is not in the closed list.
export function conflictMessage(code, language) {
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(CONFLICT_TEXT, code)) return null;
  return normLang(language) === 'en' ? CONFLICT_TEXT[code][1] : CONFLICT_TEXT[code][0];
}

// W7-BackupRecovery: age of a heartbeat for the lock dialog ("2 Stunden" / "2 hours"); the caller adds "vor" (DE) or "ago" (EN). Null for invalid input.
export function formatAge(ms, language) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const en = normLang(language) === 'en';
  const minutes = Math.floor(ms / 60000),
    hours = Math.floor(ms / 3600000),
    days = Math.floor(ms / 86400000);
  if (ms < 60000) return en ? 'less than 1 minute' : 'weniger als 1 Minute';
  if (ms < 3600000)
    return en
      ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
      : `${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'}`;
  if (ms < 86400000)
    return en ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `${hours} ${hours === 1 ? 'Stunde' : 'Stunden'}`;
  return en ? `${days} ${days === 1 ? 'day' : 'days'}` : `${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
}
