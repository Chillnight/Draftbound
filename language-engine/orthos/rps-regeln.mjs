// W7-GrammatikEngine RP-S (Speller im Produktpfad, Restfälle aus GL-7c): feste Regeln. Rein syntaktisch, ohne Lexikonzugriff,
// damit Produktpfad (language-engine/speller-kontext.mjs), Engine (engine.mjs, compound.mjs) und Vorschläge (suggest.mjs)
// dieselben Tabellen nutzen.
//
// 1. KUERZEL_RPS: weitere Kürzel mit Punkt (Fachurteil nach G27, Belege RW2024 § 82). Ohne Punkt bleibt die Basis ein Befund
//    (wenn sie kein gültiges Wort ist); mit folgendem Punkt gilt die Punktform. Wird in gl7c-regeln.mjs zu KUERZEL_MIT_PUNKT.
// 2. MEHRTEILIG_KUERZEL: mehrteilige Kürzel mit Leerzeichen („z. B.“, „i. d. R.“). Der Produktpfad liest sie als Folge aus
//    Einzelbuchstaben, Punkten und Leerzeichen; die Teile sind kein Befund, wenn die Folge als Ganzes in der Liste steht.
// 3. SPRACHE_ERSTGLIED: Nationalsprach-Adjektive als Erstglied („Polnischkenntnisse“, „Chinesischlehrer“). Sie gelten wie
//    „Deutsch“ und „Englisch“ als Erstglied (BEGIN), wenn das Wort in der Region eigenständig gilt (compound.mjs). Die
//    Endteil-Regel beginErlaubt (gl7c-regeln.mjs) bleibt. Fachurteil nach G27; das Artefakt führt diese Komposita nur lückenhaft.
// 4. ablautPartizipStellen: Ablaut im Stamm eines Partizips II („gelofen“ → „gelaufen“, „gesaufen“ ↔ „gesoffen“). Die Stellen
//    zwischen „ge“ und „en“, an denen o und au als Ablautpaar wechseln können. Die Vorschlagsbildung (suggest.mjs) setzt sie um.

/**
 * Kürzel mit Punkt, die zu KUERZEL_MIT_PUNKT (gl7c-regeln.mjs) hinzukommen (Basis ohne Punkt).
 * F7 on delivery 2 (E54 list): `usf` (und so fort), RW 2024 § 82(1), named there next to `usw.`.
 */
export const KUERZEL_RPS = Object.freeze(
  new Set([
    'usw',
    'bzw',
    'bzgl',
    'evtl',
    'ggf',
    'vgl',
    'ca',
    'inkl',
    'exkl',
    'Min',
    'Prof',
    'Fr',
    'Kap',
    'ff',
    'etc',
    'usf',
  ])
);

/** Mehrteilige Kürzel mit Leerzeichen (Teile ohne Befund, wenn die ganze Folge gilt). */
export const MEHRTEILIG_KUERZEL = Object.freeze(
  new Set([
    'z. B.',
    'u. a.',
    'd. h.',
    'u. U.',
    'i. d. R.',
    's. o.',
    's. u.',
    'u. Ä.',
    'u. ä.',
    'o. Ä.',
    'o. ä.',
    'z. T.',
    'z. Zt.',
    'd. Ä.',
    'u. v. m.',
    'u. s. w.',
    'd. i.',
    // F7 on delivery 2 (E54 list): the era abbreviations (vor/nach Christus); expert judgement under G27, not named in RW 2024 § 82.
    'v. Chr.',
    'n. Chr.',
  ])
);

/**
 * Mindestlänge des Endteils nach einem Nationalsprach-Erstglied. Kürzere Endteile („gen“, „ern“) machen Scheinkomposita wie
 * „Japanischgen“ gültig, die häufige Wörter wie „Japanischen“ berühren (orthos-qa neighbours, masking-Paare).
 */
export const SPRACHE_ENDTEIL_MIN = 5;

/** Nationalsprach-Adjektive, die als Erstglied (BEGIN) gelten, wenn sie eigenständig gelten (Fachurteil G27). */
export const SPRACHE_ERSTGLIED = Object.freeze(
  new Set([
    'Deutsch',
    'Englisch',
    'Französisch',
    'Spanisch',
    'Italienisch',
    'Portugiesisch',
    'Niederländisch',
    'Polnisch',
    'Russisch',
    'Tschechisch',
    'Slowakisch',
    'Ungarisch',
    'Rumänisch',
    'Bulgarisch',
    'Griechisch',
    'Türkisch',
    'Arabisch',
    'Chinesisch',
    'Japanisch',
    'Koreanisch',
    'Schwedisch',
    'Dänisch',
    'Norwegisch',
    'Finnisch',
    'Kroatisch',
    'Serbisch',
    'Slowenisch',
    'Hebräisch',
    'Persisch',
    'Albanisch',
    'Litauisch',
    'Lettisch',
    'Estnisch',
    'Isländisch',
    'Irisch',
    'Katalanisch',
    'Baskisch',
  ])
);

/**
 * Ablaut-Stellen im Stamm eines Partizips II (lower-case Wort): zwischen „ge“ und „en“ ein „o“ (wechselt zu „au“) oder ein
 * „au“ (wechselt zu „o“). Liefert { start, end, to } in Code-Einheiten; leer für andere Wörter.
 */
export function ablautPartizipStellen(lower) {
  if (typeof lower !== 'string' || lower.length < 6 || !lower.startsWith('ge') || !lower.endsWith('en')) return [];
  const stammEnde = lower.length - 2;
  const out = [];
  for (let p = 2; p < stammEnde; p++) {
    const ch = lower.charAt(p);
    if (ch === 'o') out.push({ start: p, end: p + 1, to: 'au' });
    else if (ch === 'a' && lower.charAt(p + 1) === 'u' && p + 2 <= stammEnde)
      out.push({ start: p, end: p + 2, to: 'o' });
  }
  return out;
}
