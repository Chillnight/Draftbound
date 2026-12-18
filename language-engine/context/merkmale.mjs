// W7-GrammatikEngine: Merkmale und Strukturen für Glossar-Abschnitte 01–10 (Paket GL-6a), vorbehaltlich C0.
// Additiv: keine Befundregel, keine Änderung an Tags, Kern oder Verträgen. Eingabe sind die Ausgaben von
// createSegmenter().segment() (context/segment-view.mjs) und createLexicalProvider().analyzeWord() (context/lexical.mjs).
// Jedes Merkmal nennt seine Grundlage: Tag (tagRaw), Satzzeichen, Verbgruppe, Wortfolge oder Lexikon-Zerlegung.
// Mehrdeutig heißt: mehrere Lesarten, das Merkmal ist eine Liste oder null. Nichts wird geraten.
// Abgeschnittene Kandidatenlisten (Analyse-Flag TRUNCATED, JS-Limit 8 Kandidaten): Merkmal null, Grund „unvollständig“.
// Schutz vor Verwechslung: Der Kern liefert keine Wortbildungs-, Valenz- oder Semantikklassen; die entsprechenden
// Merkmale stehen deshalb in tests/w7-ge-gl-6a-merkmale.test.mjs als `unsupported` mit Begründung.

import { tagFeatures } from './lexical.mjs';

export const GL6A_MERKMAL_VERSION = 'gl-6a-1';
/** Analyse-Flag TRUNCATED (lexical.mjs ANALYSIS_FLAGS). */
const TRUNCATED = 4;

/** Adverbtyp aus dem Tag ADV:<TYP> (Lexikon-Tags, Morphy-Konvention). INR = interrogativ/relativ-adverbial. */
export const ADVERB_TYP = Object.freeze({
  TMP: 'temporal',
  LOK: 'lokal',
  MOD: 'modal',
  CAU: 'kausal',
  INR: 'interrogativ',
});
/** Semantische Teile einer Präposition im Tag (PRP:<SEM>[+<SEM>]:<KASUS>). */
const PRP_SEM = new Set(['LOK', 'TMP', 'MOD', 'CAU']);
/** Wortarten ohne Flexion (06.05). */
const UNFLEKTIERT = new Set(['ADV', 'ADP', 'CCONJ', 'SCONJ', 'PART', 'INTJ']);
/** Modalverben nach Lemma (Lexikon-Lemmata). */
const MODAL_LEMMA = new Set(['müssen', 'können', 'wollen', 'sollen', 'dürfen', 'mögen', 'möchten']);
/** Hilfsverben nach Lemma. */
const AUX_LEMMA = new Set(['haben', 'sein', 'werden']);
/** Trennbare und untrennbare Verbpräfixe (08.12, 09.23, 09.24); mehrdeutige Präfixe bleiben leer. */
const PRAEFIX_UNTRENNBAR = ['be', 'emp', 'ent', 'er', 'ver', 'zer', 'miss'];
const PRAEFIX_TRENNBAR = [
  'ab',
  'an',
  'auf',
  'aus',
  'bei',
  'ein',
  'mit',
  'nach',
  'vor',
  'weg',
  'zu',
  'zurück',
  'her',
  'hin',
  'dar',
  'heran',
  'los',
  'fest',
];
const PRAEFIX_MEHRDEUTIG = ['über', 'unter', 'um', 'durch', 'hinter', 'wider', 'voll'];
/** Konzessiv-/Konditional-Subjunktionen (Lemma-Liste, geschlossen). */
export const KONZESSIV_LEMMA = Object.freeze(['obwohl', 'obgleich', 'obschon', 'wenngleich']);
export const KONDITIONAL_LEMMA = Object.freeze(['wenn', 'falls', 'sofern']);
/** Silben-Anlaute (Konsonantengruppen, die als Onset gelten). */
const ONSET = [
  'tsch',
  'schl',
  'schr',
  'schw',
  'spr',
  'str',
  'sch',
  'pfl',
  'pf',
  'pl',
  'pr',
  'bl',
  'br',
  'dr',
  'fl',
  'fr',
  'gl',
  'gr',
  'kl',
  'kn',
  'kr',
  'kv',
  'tr',
  'zw',
  'gn',
  'sp',
  'st',
  'ch',
  'ph',
  'th',
  'qu',
  'hr',
  'hl',
];
/** Vokal-Diphthonge, die einen Silbenkern bilden. */
const DIPHTHONG = new Set(['ei', 'ie', 'eu', 'äu', 'au', 'ai', 'ay', 'ey', 'oy']);
/** Grapheme: Trigraphen und Digraphen (Zeichengruppen mit einem Laut). */
const TRIGRAPHEN = ['tsch', 'sch', 'dsch'];
const DIGRAPHEN = ['ch', 'ck', 'ng', 'ph', 'pf', 'qu', 'th', 'ei', 'ie', 'eu', 'äu', 'au', 'ai', 'ay', 'ey', 'oy'];
/** Fugenelemente für Determinativ-Komposita (05.28). */
const FUGEN = ['es', 'en', 'er', 's', 'n', 'e'];

const eindeutig = (arr) => {
  const u = [...new Set(arr.filter((v) => v !== undefined && v !== null))];
  return u.length === 1 ? u[0] : null;
};
const menge = (arr) => [...new Set(arr.filter((v) => v !== undefined && v !== null))].sort();

/**
 * Semantik- und Kasusteile aus einem Originaltag. ADV:<TYP> liefert den Adverbtyp, PRP:<SEM>:<KASUS> die semantischen
 * Teile der Präposition. Andere Tags: keine Zusatzmerkmale.
 * @returns {{ adverbTyp?: string|null, praepSemantik?: string[]|null }}
 */
export function tagMerkmale(tag) {
  const p = String(tag).split(':');
  if (p[0] === 'ADV') return { adverbTyp: ADVERB_TYP[p[1]] ?? null };
  if (p[0] === 'PRP') {
    const sem = (p[1] ?? '')
      .split('+')
      .filter((s) => PRP_SEM.has(s))
      .map((s) => ADVERB_TYP[s]);
    return { praepSemantik: sem.length ? sem : null };
  }
  return {};
}

/** Kandidat mit Merkmalen aus dem Lexikon und den Zusatzmerkmalen aus dem Tag. */
function kandidat(k) {
  return {
    lemma: k.lemma,
    tag: k.tagRaw,
    pos: k.pos,
    f: k.features ?? {},
    sem: tagMerkmale(k.tagRaw),
    regionen: k.regions ?? {},
    quelle: k.source,
    kennzeichen: k.flags ?? 0,
  };
}

/**
 * Segmentierung und Lexik eines Textes. Satzanfangsflag wie der Kern: erstes Wort des ersten Teilsatzes.
 * @returns {{ text: string, tokens: object[], woerter: Map<number, object>, saetze: object[] }}
 */
export function analysiereText(text, { segmenter, lexikon, sprache = 'de-DE', morphologie = null }) {
  const seg = segmenter.segment(text);
  const anfang = new Set();
  seg.sentences.forEach((_, si) => {
    const erster = seg.clauses.find((c) => c.sentence === si && c.words.length > 0);
    if (erster) anfang.add(erster.words[0]);
  });
  const woerter = new Map();
  seg.tokens.forEach((t, ti) => {
    if (t.kind !== 'word' && t.kind !== 'number') return;
    const wort = text.slice(t.start, t.end);
    // Geschlossene Klasse (RUNDE1 §5): vollständige Lesarten aus dem Produktlexikon; die Kandidatengrenze gilt nur für offene Klassen.
    if (morphologie && GESCHLOSSENE_KLASSE.has(wort.toLowerCase())) {
      const vollstaendig = morphologie.lookup(wort.toLowerCase()).map((e) => kandidatAusTag(e.lemma, e.tag));
      woerter.set(ti, { ti, text: wort, unvollst: false, vollstaendig: true, kand: vollstaendig });
      return;
    }
    const r = lexikon.analyzeWord(wort, { sentenceInitial: anfang.has(ti), language: sprache });
    woerter.set(ti, { ti, text: wort, unvollst: (r.flags & TRUNCATED) !== 0, kand: r.candidates.map(kandidat) });
  });
  const saetze = seg.sentences.map((s, si) => ({
    index: si,
    tokStart: s.tokStart,
    tokEnd: s.tokEnd,
    terminal: String.fromCodePoint(s.terminal),
    teile: seg.clauses
      .filter((c) => c.sentence === si)
      .map((c) => ({ woerter: c.words.slice(), grenze: c.endBoundary })),
  }));
  return { text, tokens: seg.tokens, woerter, saetze };
}

const finit = (k) => k.tag.startsWith('VER') && k.f.person !== undefined;
const imperativ = (k) => k.tag.startsWith('VER') && k.f.mood === 'imp';
const infinit = (k) => k.tag.startsWith('VER') && ['inf', 'infzu', 'part1', 'part2'].includes(k.f.verbForm);
const wortOf = (an, ti) => an.woerter.get(ti);

/**
 * Satzart nach Satzschlusszeichen und Verbstellung (11.15–11.21). Fragesatz mit W-Wort am Anfang: Ergänzungsfrage.
 * Fragesatz mit finitem Verb an Position 1: Entscheidungsfrage. Ausruf mit Imperativ an Position 1: Imperativ.
 * @returns {'deklarativ'|'entscheidungsfrage'|'ergaenzungsfrage'|'interrogativ'|'imperativ'|'exklamativ'|'unbestimmt'}
 */
export function satzart(an, si) {
  const s = an.saetze[si];
  const ersterTi = s.teile[0]?.woerter[0];
  const w0 = ersterTi === undefined ? undefined : wortOf(an, ersterTi);
  if (s.terminal === '.') return 'deklarativ';
  if (!w0) return 'unbestimmt';
  const v1 = w0.kand.some(finit) || w0.kand.some(imperativ);
  if (s.terminal === '?') {
    if (w0.kand.some((k) => k.sem.adverbTyp === 'interrogativ' || k.tag.startsWith('PRO:RIN')))
      return 'ergaenzungsfrage';
    return v1 ? 'entscheidungsfrage' : 'interrogativ';
  }
  if (s.terminal === '!') return v1 && w0.kand.some(imperativ) ? 'imperativ' : 'exklamativ';
  return 'unbestimmt';
}

/**
 * Verbgruppe eines Teilsatzes: Typ (V2 Hauptsatz, V1, VL Nebensatz mit Subjunktion), finites Verb, infinite Teile,
 * Vorfeld, Mittelfeld, linke und rechte Satzklammer. Nachfeld bleibt null (nicht erkennbar ohne Ausklammerung).
 * Abgeschnitten (TRUNCATED) in einem Wort des Teilsatzes: Typ null.
 */
export function verbgruppe(an, si, ti) {
  const teil = an.saetze[si].teile[ti];
  const ws = teil.woerter.map((id) => wortOf(an, id));
  if (ws.some((w) => !w)) return { typ: null, grund: 'unbekanntes Wort' };
  // Abgeschnittene Kandidatenlisten: die Struktur bleibt bestimmt, sie wird mit unsicher = true markiert.
  const unsicher = ws.some((w) => w.unvollst);
  const vl = ws[0] !== undefined && ws[0].kand.some((k) => k.pos === 'SCONJ');
  let finitum = -1;
  const nonfinit = [];
  const zus = [];
  if (vl) {
    // Nebensatz (Verbletztstellung): das finite Verb ist das letzte Verbwort mit finiter Lesart. Davor stehende
    // Infinite (gearbeitet in „weil er gearbeitet hat“, kommen in „weil er kommen wird“) gehören zum Verbkomplex.
    const verbIdx = ws
      .map((w, i) => (i > 0 && w.kand.some((k) => finit(k) || infinit(k)) ? i : -1))
      .filter((i) => i >= 0);
    const letzt = verbIdx.length ? verbIdx[verbIdx.length - 1] : -1;
    if (letzt >= 0 && ws[letzt].kand.some(finit)) {
      finitum = letzt;
      verbIdx.forEach((i) => {
        if (i < letzt && ws[i].kand.some(infinit)) nonfinit.push(i);
      });
    }
  } else {
    ws.forEach((w, i) => {
      // Am Satzanfang kein Verb, wenn das Wort auch eine nominale oder partikelhafte Lesart hat (Ein, Die, Weil).
      const nominalAmStart =
        i === 0 && w.kand.some((k) => ['DET', 'NOUN', 'PROPN', 'ADJ', 'ADP', 'SCONJ', 'CCONJ'].includes(k.pos));
      if (finitum < 0 && !nominalAmStart && w.kand.some((k) => finit(k) || (i === 0 && imperativ(k)))) {
        finitum = i;
        return;
      }
      if (finitum >= 0 && w.kand.some(infinit)) nonfinit.push(i);
      else if (finitum >= 0 && w.kand.some((k) => k.tag === 'ZUS')) zus.push(i);
    });
  }
  if (finitum < 0)
    return {
      typ: 'ohne_finitum',
      unsicher,
      finitum: null,
      nonfinit: [],
      vorfeld: [],
      mittelfeld: [],
      linkeKlammer: [],
      rechteKlammer: [],
      nachfeld: null,
      ws,
    };
  const typ = vl ? 'VL' : finitum === 0 ? 'V1' : 'V2';
  let rechte;
  let mitte;
  let links;
  if (typ === 'VL') {
    rechte = [...nonfinit, finitum].sort((a, b) => a - b);
    links = [0];
    mitte = ws.map((_, i) => i).filter((i) => i > 0 && i < rechte[0]);
  } else {
    rechte = [...nonfinit, ...zus].sort((a, b) => a - b);
    links = [finitum];
    const ende = rechte.length ? rechte[0] : ws.length;
    mitte = ws.map((_, i) => i).filter((i) => i > finitum && i < ende);
  }
  const vorfeld = typ === 'V2' ? ws.map((_, i) => i).filter((i) => i < finitum) : [];
  const id = (list) => list.map((i) => ws[i].ti);
  return {
    typ,
    unsicher,
    finitum: ws[finitum].ti,
    nonfinit: id(nonfinit),
    zus: id(zus),
    vorfeld: id(vorfeld),
    mittelfeld: id(mitte),
    linkeKlammer: id(links),
    rechteKlammer: id(rechte),
    nachfeld: null,
    ws,
  };
}

/** Lesarten des finiten Verbs eines Teilsatzes (nur finite Kandidaten, Imperativ bei Position 0). */
function finitLesarten(w) {
  return w.kand.filter((k) => finit(k) || imperativ(k));
}

/**
 * Tempus, Diathese und Modus aus dem Verbkomplex (08.29–08.35, 09.01–09.05, 09.11–09.17).
 * zeit: praesens | praeteritum | perfekt | plusquamperfekt | futur1 | futur2 | null
 * diathese: aktiv | vorgangspassiv | zustandspassiv_oder_perfekt | unpersoenlich_passiv? (nicht hier) | modal | null
 * modus: indikativ | konjunktiv1 | konjunktiv2 | imperativ | null (mehrdeutig)
 */
export function verbstatus(an, si, ti) {
  const vg = verbgruppe(an, si, ti);
  if (vg.typ === null || vg.typ === 'ohne_finitum')
    return { zeit: null, diathese: null, modus: null, modusLesarten: null, grund: vg.grund ?? 'kein Finitum' };
  const fin = vg.ws[vg.ws.findIndex((w) => w.ti === vg.finitum)];
  const nf = vg.nonfinit.map((id) => wortOf(an, id));
  if (fin.unvollst || nf.some((w) => w.unvollst)) {
    return {
      zeit: null,
      diathese: null,
      modus: null,
      modusLesarten: null,
      grund: 'Verbform unvollständig (abgeschnittene Analyse)',
    };
  }
  const les = finitLesarten(fin);
  const lemma = eindeutig(les.map((k) => k.lemma));
  const tempus = eindeutig(les.map((k) => k.f.tense));
  const modusKuerzel = menge(les.map((k) => k.f.mood));
  const modusName = { ind: 'indikativ', subj1: 'konjunktiv1', subj2: 'konjunktiv2', imp: 'imperativ' };
  const modusLesarten = modusKuerzel.map((m) => modusName[m] ?? m);
  const modusWert = modusLesarten.length === 1 ? modusLesarten[0] : null;
  const praesens = tempus === 'pres';
  const praeteritum = tempus === 'past';
  const letzt = nf.length ? nf[nf.length - 1] : null;
  const letztForm = letzt
    ? eindeutig(letzt.kand.filter((k) => k.tag.startsWith('VER')).map((k) => k.f.verbForm))
    : null;
  const vorher = nf.slice(0, -1).some((w) => w.kand.some((k) => k.tag.startsWith('VER') && k.f.verbForm === 'part2'));
  const ergebnis = (zeit, diathese, grund = null) => ({ zeit, diathese, modus: modusWert, modusLesarten, grund });
  if (!nf.length) {
    return ergebnis(praesens ? 'praesens' : praeteritum ? 'praeteritum' : null, 'aktiv');
  }
  if (lemma === 'werden' && letztForm === 'part2') {
    return {
      zeit: praesens ? 'praesens' : praeteritum ? 'praeteritum' : null,
      diathese: 'vorgangspassiv',
      modus: modusWert,
      modusLesarten,
      grund: null,
    };
  }
  if (lemma === 'werden' && letztForm === 'inf') {
    if (!praesens)
      return {
        zeit: null,
        diathese: 'aktiv',
        modus: modusWert,
        modusLesarten,
        grund: 'werden im Präteritum + Infinitiv: nicht zugeordnet',
      };
    const perfektInf = letzt.kand.some((k) => k.tag.startsWith('VER') && ['haben', 'sein'].includes(k.lemma));
    return {
      zeit: perfektInf && vorher ? 'futur2' : 'futur1',
      diathese: 'aktiv',
      modus: modusWert,
      modusLesarten,
      grund: null,
    };
  }
  if (lemma === 'haben' && letztForm === 'part2') {
    return {
      zeit: praesens ? 'perfekt' : praeteritum ? 'plusquamperfekt' : null,
      diathese: 'aktiv',
      modus: modusWert,
      modusLesarten,
      grund: null,
    };
  }
  if (lemma === 'sein' && letztForm === 'part2') {
    return {
      zeit: null,
      diathese: 'zustandspassiv_oder_perfekt',
      modus: modusWert,
      modusLesarten,
      grund: 'sein + Partizip II: Perfekt oder Zustandspassiv',
    };
  }
  if (MODAL_LEMMA.has(lemma) && letztForm === 'inf') {
    return {
      zeit: praesens ? 'praesens' : praeteritum ? 'praeteritum' : null,
      diathese: 'modal',
      modus: modusWert,
      modusLesarten,
      grund: null,
    };
  }
  return { zeit: null, diathese: null, modus: modusWert, modusLesarten, grund: 'Verbkomplex nicht eindeutig' };
}

/**
 * Zeitbezug eines Nebensatzes zum Hauptsatz (08.37–08.39, C-K): gleichzeitig, vorzeitig, nachzeitig.
 * Vorzeitig: Nebensatz Perfekt/Plusquamperfekt bei Hauptsatz Präsens/Präteritum. Nachzeitig: Nebensatz Futur I.
 */
export function zeitbezug(an, si) {
  const haupt = verbstatus(an, si, 0);
  const neben = an.saetze[si].teile.length > 1 ? verbstatus(an, si, 1) : null;
  if (!neben || !haupt.zeit || !neben.zeit) return null;
  if (neben.zeit === 'futur1') return 'nachzeitig';
  if (['perfekt', 'plusquamperfekt'].includes(neben.zeit) && ['praesens', 'praeteritum'].includes(haupt.zeit))
    return 'vorzeitig';
  if (['praesens', 'praeteritum'].includes(neben.zeit) && ['praesens', 'praeteritum'].includes(haupt.zeit)) {
    return neben.zeit === haupt.zeit ? 'gleichzeitig' : 'ungeklärt';
  }
  return 'ungeklärt';
}

/**
 * Kasus eines Nominal-Kerns aus Determinierer und Kopf (07.13–07.17, 10.07, 10.13). Nur Kongruenz von Numerus und Genus
 * zwischen Determinierer und Kopf; ohne Determinierer nur die Kopf-Lesarten. Mehrere Lesarten: Liste.
 */
function kasusDesKerns(det, kopf) {
  if (!kopf || kopf.unvollst || (det && det.unvollst)) return { kasus: null, grund: 'unvollständig' };
  const kopfK = kopf.kand.filter((k) => (k.pos === 'NOUN' || k.pos === 'PROPN') && k.f.case !== undefined);
  if (!kopfK.length) return { kasus: null, grund: 'kein Kopf mit Kasus' };
  const detK = det ? det.kand.filter((k) => k.pos === 'DET' && k.f.case !== undefined) : null;
  const passt = (d, n) =>
    (!d.f.number || !n.f.number || d.f.number === n.f.number) &&
    (!d.f.gender || !n.f.gender || d.f.gender === n.f.gender);
  const kasus = [];
  for (const n of kopfK) {
    if (!detK) {
      kasus.push(n.f.case);
      continue;
    }
    for (const d of detK) if (passt(d, n) && d.f.case === n.f.case) kasus.push(n.f.case);
  }
  const u = menge(kasus);
  if (!u.length) return { kasus: null, grund: 'Determinierer und Kopf nicht kongruent' };
  return { kasus: u.length === 1 ? u[0] : u, grund: null };
}

/** Numerus eines Nominal-Kerns aus Determinierer und Kopf. */
function numerusDesKerns(det, kopf) {
  const zahlen = [];
  for (const n of kopf.kand.filter((k) => k.pos === 'NOUN' || k.pos === 'PROPN')) {
    if (n.f.number && (!det || det.kand.some((d) => d.pos === 'DET' && (!d.f.number || d.f.number === n.f.number))))
      zahlen.push(n.f.number);
  }
  const u = menge(zahlen);
  return u.length === 1 ? u[0] : u.length ? u : null;
}

/** Nominalgruppe und Präpositionalgruppe eines Teilsatzes (10.02–10.12, 10.31–10.34). Gruppen: NP, PP, VP, AP, ADV, sonst. */
export function gruppen(an, si, ti) {
  const teil = an.saetze[si].teile[ti];
  const ws = teil.woerter.map((id) => wortOf(an, id));
  const hat = (w, pos) => w && w.kand.some((k) => k.pos === pos);
  const istDet = (w) => hat(w, 'DET');
  const istAdjAttr = (w) =>
    w && w.kand.some((k) => k.pos === 'ADJ' && k.f.inflection !== undefined && k.f.predicative === undefined);
  const istKopf = (w) => hat(w, 'NOUN') || hat(w, 'PROPN');
  const out = [];
  let i = 0;
  while (i < ws.length) {
    const w = ws[i];
    if (!w) {
      i++;
      continue;
    }
    // Infinitivgruppe „zu + Infinitiv“ (08.23, 09.19): das Wort „zu“ gehört zur Verbgruppe.
    const naechstes = ws[i + 1];
    if (
      w.text.toLowerCase() === 'zu' &&
      naechstes &&
      naechstes.kand.some((k) => k.f.verbForm === 'infzu' || k.f.verbForm === 'inf')
    ) {
      out.push({ typ: 'VP', tokens: [w.ti, naechstes.ti], kopf: naechstes.ti, infinitivgruppe: true });
      i += 2;
      continue;
    }
    const praepositionKandidat =
      hat(w, 'ADP') && !w.kand.some((k) => ['ADJ', 'NOUN', 'PROPN', 'VERB', 'AUX', 'MODAL'].includes(k.pos));
    if (praepositionKandidat) {
      const start = i;
      i++;
      const np = nominalgruppe(ws, i);
      i = np.ende;
      out.push({
        typ: 'PP',
        tokens: ws.slice(start, i).map((x) => x.ti),
        kopf: w.ti,
        np: np.kopf ?? null,
        semantik: w.kand.find((k) => k.sem.praepSemantik)?.sem.praepSemantik ?? null,
        unvollst: w.unvollst || (np.kopf?.unvollst ?? false),
      });
      continue;
    }
    if (istDet(w) || istAdjAttr(w) || istKopf(w)) {
      const np = nominalgruppe(ws, i);
      out.push({
        typ: np.kopf ? 'NP' : 'AP',
        tokens: ws.slice(i, np.ende).map((x) => x.ti),
        kopf: np.kopf ? np.kopf.ti : null,
        det: np.det ? np.det.ti : null,
        adjektive: np.adj.map((x) => x.ti),
        np: np,
        unvollst: ws.slice(i, np.ende).some((x) => x.unvollst),
      });
      i = np.ende;
      continue;
    }
    // Prädikative oder adverbiale Adjektive ohne Verblesart bilden eine Adjektivphrase (10.09); ein Gradadverb davor gehört dazu.
    if (hat(w, 'ADJ') && !w.kand.some((k) => k.tag.startsWith('VER')) && !istAdjAttr(w)) {
      const davor = out[out.length - 1];
      if (davor && davor.typ === 'ADV' && davor.tokens.length === 1 && davor.tokens[0] === ws[i - 1]?.ti) {
        out.pop();
        out.push({ typ: 'AP', tokens: [davor.tokens[0], w.ti], kopf: w.ti });
      } else {
        out.push({ typ: 'AP', tokens: [w.ti], kopf: w.ti });
      }
      i++;
      continue;
    }
    if (w.kand.some(infinit) || w.kand.some(finit) || w.kand.some((k) => k.tag === 'ZUS')) {
      // Eine Verbgruppe endet vor Wörtern mit nominaler Lesart (einen, Hund): „einen“ ist auch ein Infinitiv.
      // Sie endet auch vor einem Adjektiv ohne Verblesart (ist [schön]).
      let j = i;
      while (
        j < ws.length &&
        ws[j] &&
        !ws[j].kand.some((k) => ['DET', 'NOUN', 'PROPN', 'PRON', 'ADP'].includes(k.pos)) &&
        !(ws[j].kand.some((k) => k.pos === 'ADJ') && !ws[j].kand.some((k) => k.tag.startsWith('VER'))) &&
        ws[j].kand.some((k) => k.tag.startsWith('VER') || k.tag === 'ZUS')
      )
        j++;
      out.push({ typ: 'VP', tokens: ws.slice(i, j).map((x) => x.ti), kopf: ws[j - 1].ti });
      i = j;
      continue;
    }
    if (hat(w, 'ADV')) {
      out.push({
        typ: 'ADV',
        tokens: [w.ti],
        kopf: w.ti,
        adverbTyp: menge(w.kand.map((k) => k.sem.adverbTyp))[0] ?? null,
      });
      i++;
      continue;
    }
    out.push({ typ: 'sonst', tokens: [w.ti], kopf: w.ti });
    i++;
  }
  return out;
}

/** Nominalgruppe ab Position i: Determinierer, attributive Adjektive, Kopf (letztes Nomen). */
function nominalgruppe(ws, i) {
  let j = i;
  let det = null;
  const adj = [];
  if (ws[j] && ws[j].kand.some((k) => k.pos === 'DET')) {
    det = ws[j];
    j++;
  }
  while (
    ws[j] &&
    ws[j].kand.some((k) => k.pos === 'ADJ' && k.f.inflection !== undefined && k.f.predicative === undefined)
  ) {
    adj.push(ws[j]);
    j++;
  }
  let kopf = null;
  if (ws[j] && ws[j].kand.some((k) => k.pos === 'NOUN' || k.pos === 'PROPN')) {
    kopf = ws[j];
    j++;
  }
  // Ohne Kopf: verbrauchte Wörter (Determinierer, Adjektive) überspringen, mindestens ein Wort, damit die Schleife endet.
  if (!kopf) return { det: null, adj: [], kopf: null, ende: Math.max(i + 1, j), kasus: null, numerus: null };
  const kas = kasusDesKerns(det, kopf);
  return { det, adj, kopf, ende: j, kasus: kas.kasus, kasusGrund: kas.grund, numerus: numerusDesKerns(det, kopf) };
}

/** Silbenkerne, Silbengrenzen, Anlaut und Auslaut eines Wortes (02.12–02.18), heuristisch nach Vokalgruppen. */
export function silben(wort) {
  const w = wort.toLowerCase();
  const istV = (c) => 'aeiouäöüy'.includes(c);
  const kerne = [];
  let i = 0;
  while (i < w.length) {
    if (!istV(w[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < w.length && istV(w[j])) j++;
    const gruppe = w.slice(i, j);
    if (gruppe.length === 2 && DIPHTHONG.has(gruppe)) kerne.push({ start: i, end: j });
    else {
      let s = i;
      for (let k = i + 1; k < j; k++)
        if (w[k] !== w[k - 1]) {
          kerne.push({ start: s, end: k });
          s = k;
        }
      kerne.push({ start: s, end: j });
    }
    i = j;
  }
  const anlaut = kerne.length ? w.slice(0, kerne[0].start) : w;
  const auslaut = kerne.length ? w.slice(kerne[kerne.length - 1].end) : '';
  const grenzen = [];
  for (let k = 0; k + 1 < kerne.length; k++) {
    const lauf = w.slice(kerne[k].end, kerne[k + 1].start);
    if (lauf.length === 0) {
      grenzen.push(kerne[k].end);
      continue;
    }
    if (lauf.length === 1) {
      grenzen.push(kerne[k].end);
      continue;
    }
    const onset = ONSET.find((o) => lauf.endsWith(o) && o.length <= lauf.length);
    grenzen.push(onset ? kerne[k].end + lauf.length - onset.length : kerne[k].end + 1);
  }
  const silbenText = [];
  let anfang = 0;
  for (const g of grenzen) {
    silbenText.push(w.slice(anfang, g));
    anfang = g;
  }
  silbenText.push(w.slice(anfang));
  const vokal = (c) => c !== undefined && 'aeiouäöüy'.includes(c);
  return {
    kerne: kerne.length,
    anlaut,
    auslaut,
    grenzen,
    silben: silbenText,
    offen: silbenText.filter((s) => vokal(s.at(-1))),
    geschlossen: silbenText.filter((s) => !vokal(s.at(-1))),
  };
}

/** Grapheme eines Wortes: Trigraph (sch), Digraph (ch, ei …) oder Einzelbuchstabe (02.27, 02.30, 02.31). */
export function grapheme(wort) {
  const w = wort.toLowerCase();
  const out = [];
  let i = 0;
  while (i < w.length) {
    const tri = TRIGRAPHEN.find((t) => w.startsWith(t, i));
    if (tri) {
      out.push({ text: tri, typ: 'trigraph' });
      i += tri.length;
      continue;
    }
    const di = DIGRAPHEN.find((t) => w.startsWith(t, i));
    if (di) {
      out.push({ text: di, typ: 'digraph' });
      i += di.length;
      continue;
    }
    out.push({ text: w[i], typ: 'buchstabe' });
    i++;
  }
  return out;
}

/** Akronym: Folge nur aus Großbuchstaben, mindestens zwei (06/04.26). Initialwort (04.27) ist nicht unterscheidbar. */
export function istAkronym(wort) {
  return /^[A-ZÄÖÜ]{2,}$/u.test(wort);
}

/** Flexionsendung als Rest des Lemmas-Vergleichs (05.15). Umlaut-/Stammänderung: null (nicht als Endung erkennbar). */
export function flexionsendung(wort, lemma) {
  if (!wort.startsWith(lemma) && wort.toLowerCase().startsWith(lemma.toLowerCase())) return wort.slice(lemma.length);
  if (wort.startsWith(lemma)) return wort.slice(lemma.length);
  return null;
}

/** Verbpräfix-Klasse aus dem Lemma (08.12, 09.23, 09.24): untrennbar, trennbar, mehrdeutig oder null. */
export function praefixKlasse(lemma, lexikon) {
  const l = lemma.toLowerCase();
  // Der Rest nach dem Präfix muss ein Verb sein (bellen: „be“ + „llen“ ist kein Verb). Ohne Lexikon: nur die Länge.
  const restIstVerb = (p) => {
    const rest = l.slice(p.length);
    if (!lexikon) return rest.length >= 3;
    return lexikon
      .analyzeWord(rest, { sentenceInitial: false, language: 'de-DE' })
      .candidates.some((c) => c.pos === 'VERB');
  };
  const treffer = (list) => list.filter((p) => l.startsWith(p) && restIstVerb(p));
  if (treffer(PRAEFIX_MEHRDEUTIG).length) return 'mehrdeutig';
  const u = treffer(PRAEFIX_UNTRENNBAR).length > 0;
  const t = treffer(PRAEFIX_TRENNBAR).length > 0;
  if (u && !t) return 'untrennbar';
  if (t && !u) return 'trennbar';
  return null;
}

/**
 * Determinativ-Kompositum aus zwei Lexikon-Teilen (05.19–05.21, 05.24–05.28). Teile werden mit dem Lexikon geprüft;
 * das Grundwort ist das letzte Glied (Nomen). Liefert null, wenn keine Zerlegung mit zwei bekannten Gliedern passt.
 */
export function kompositumZerlegung(wort, lexikon, sprache = 'de-DE') {
  const nomen = (s, anfang) => {
    const txt = anfang ? s.charAt(0).toUpperCase() + s.slice(1) : s;
    const r = lexikon.analyzeWord(txt, { sentenceInitial: false, language: sprache });
    // Abgeschnittene Listen reichen für die Existenzfrage „ist dies ein Nomen“ (Lesart vorhanden) aus.
    return r.candidates;
  };
  // Fugen längste zuerst, leere Fuge zuletzt (Liebesbrief: Liebe + s + Brief, nicht Lieb + es).
  const fugenReihe = [...FUGEN, ''];
  for (let i = 3; i <= wort.length - 3; i++) {
    const links = wort.slice(0, i);
    const rechts = wort.slice(i);
    const rk = nomen(rechts, true).filter((k) => k.pos === 'NOUN');
    if (!rk.length) continue;
    for (const fuge of fugenReihe) {
      if (!links.endsWith(fuge) || links.length - fuge.length < 3) continue;
      const basis = links.slice(0, links.length - fuge.length);
      const lk = nomen(basis, true).filter(
        (k) => k.pos === 'NOUN' || k.pos === 'ADJ' || k.pos === 'VERB' || k.pos === 'PROPN'
      );
      if (!lk.length) continue;
      return {
        erstglied: basis,
        fuge,
        zweitglied: rechts.charAt(0).toUpperCase() + rechts.slice(1),
        typ: 'determinativ',
      };
    }
  }
  return null;
}

/** Nominalgruppen eines Teilsatzes (NP-Gruppen aus gruppen()). */
function npGruppen(an, si, ti) {
  return gruppen(an, si, ti).filter((g) => g.typ === 'NP');
}

/** Subjekt-Kandidaten: Köpfe von Nominalgruppen mit eindeutigem Nominativ (10.13, 09.17). */
export function subjektKandidaten(an, si, ti) {
  return npGruppen(an, si, ti)
    .filter((g) => g.np && g.np.kasus === 'nom')
    .map((g) => g.kopf);
}

/**
 * Subjektlosigkeit (08.18, 09.17): true, wenn keine Nominalgruppe im Teilsatz Nominativ haben kann; null, wenn ein
 * Kasus unbekannt oder mehrdeutig ist (nichts geraten).
 */
export function subjektlos(an, si, ti) {
  const nps = npGruppen(an, si, ti);
  if (nps.some((g) => !g.np || g.np.kasus === null)) return null;
  if (subjektKandidaten(an, si, ti).length) return false;
  if (nps.some((g) => Array.isArray(g.np.kasus) && g.np.kasus.includes('nom'))) return null;
  return true;
}

/** Objekt-Kandidaten mit eindeutigem Kasus (10.15–10.17), ohne Subjekt-Kandidaten. Valenzprüfung entfällt. */
export function objektKandidaten(an, si, ti, kasus) {
  const subj = subjektKandidaten(an, si, ti);
  return npGruppen(an, si, ti)
    .filter((g) => g.np && g.np.kasus === kasus && !subj.includes(g.kopf))
    .map((g) => g.kopf);
}

/** Attribute im Teilsatz: attributive Adjektive, Genitiv- und Präpositionalattribute nach einer Nominalgruppe (10.31–10.34). */
export function attribute(an, si, ti) {
  const gr = gruppen(an, si, ti);
  const out = { adjektiv: [], genitiv: [], praeposition: [] };
  gr.forEach((g, gi) => {
    if (g.typ === 'NP' && g.adjektive) out.adjektiv.push(...g.adjektive);
    if (g.typ === 'NP' && g.np && g.np.kasus === 'gen' && gi > 0 && gr[gi - 1].typ === 'NP')
      out.genitiv.push(...g.tokens);
    if (g.typ === 'PP' && gi > 0 && gr[gi - 1].typ === 'NP') out.praeposition.push(...g.tokens);
  });
  return out;
}

/** Verbalkomplex: finites Verb, infinite Teile und Verbzusatz eines Teilsatzes (08.28, 10.14). */
export function verbalkomplex(an, si, ti) {
  const vg = verbgruppe(an, si, ti);
  if (vg.typ === null || vg.typ === 'ohne_finitum') return [];
  return [vg.finitum, ...vg.nonfinit, ...vg.zus].sort((a, b) => a - b);
}

/** Doppelinfinitiv (08.27): zwei aufeinanderfolgende Infinitive am Ende des Verbkomplexes. */
export function doppelinfinitiv(an, si, ti) {
  const vg = verbgruppe(an, si, ti);
  if (!vg.ws || vg.nonfinit.length < 2) return false;
  const letzte = vg.nonfinit.slice(-2).map((id) => wortOf(an, id));
  return letzte.every((w) => w && w.kand.some((k) => k.tag.startsWith('VER') && k.f.verbForm === 'inf'));
}

/** Kopulaverb (08.04): finites Verb mit Lemma sein, werden oder bleiben und einem prädikativen Teil im Teilsatz. */
export function kopulaVerb(an, si, ti) {
  const vg = verbgruppe(an, si, ti);
  if (!vg.ws || vg.finitum === null) return false;
  const fin = wortOf(an, vg.finitum);
  const lemma = eindeutig(fin.kand.filter((k) => finit(k)).map((k) => k.lemma));
  const pradikativ = vg.ws.some((w) => w && w.kand.some((k) => k.f.predicative === 'yes'));
  return ['sein', 'werden', 'bleiben'].includes(lemma) && pradikativ;
}

/** Reflexives Verb (08.13): Teilsatz enthält ein Reflexivpronomen (Tag PRO:REF). */
export function reflexivesVerb(an, si, ti) {
  const teil = an.saetze[si].teile[ti];
  return teil.woerter.some((id) => wortOf(an, id)?.kand.some((k) => k.f.pronType === 'rfl'));
}

/** Suffix-Klasse nach geschlossener Liste (05.12, 05.18): längstes Suffix, Reststamm mindestens drei Buchstaben. */
export function suffixKlasse(wort) {
  const l = wort.toLowerCase();
  const liste = [
    'schaft',
    'heit',
    'keit',
    'ung',
    'lich',
    'isch',
    'chen',
    'lein',
    'tum',
    'nis',
    'bar',
    'los',
    'ig',
    'in',
  ];
  const treffer = liste.find((s) => l.endsWith(s) && l.length - s.length >= 3);
  return treffer ?? null;
}

/** Zirkumfix ge…t / ge…en bei Partizip II (05.14): Wort mit Partizip-II-Lesart und Präfix ge- sowie Suffix -t oder -en. */
export function zirkumfixPartizip(wort, kandidaten) {
  const l = wort.toLowerCase();
  const partizip = kandidaten.some((k) => k.tag.startsWith('VER') && k.f.verbForm === 'part2');
  return partizip && l.startsWith('ge') && (l.endsWith('t') || l.endsWith('en')) && l.length >= 6;
}

/** Satzweise Zählung der Satzzeichen (01.25): Anzahl der Satzzeichen-Tokens im Text. */
export function satzzeichenAnzahl(an) {
  return an.tokens.filter((t) => t.kind === 'punct').length;
}

/** Antwortpartikel als Ein-Wort-Satz (06.24): einziges Wort ist Adverb (Modalpartikel), Negation oder Interjektion. */
export function antwortPartikel(an, si) {
  const teile = an.saetze[si].teile;
  if (teile.length !== 1 || teile[0].woerter.length !== 1) return false;
  const w = wortOf(an, teile[0].woerter[0]);
  return !!w && w.kand.some((k) => ['ADV', 'PART', 'INTJ'].includes(k.pos));
}

// ---------------------------------------------------------------- Runde 1 (GL-6a, RUNDE1-AUFTRAG)
// Kern unverändert. Geschlossene Klassen (§5) nutzen vollständige Lesarten des Produktlexikons (morphology-fsa.mjs).
// Listen sind eigene, mit Quellenbezug gekennzeichnete Listen; Heuristiken tragen die Sicherheitsklasse likely.

/** Geschlossene Klassen (§5): Artikel, Personalpronomen, Possessiva, Demonstrativa, Relativ- und Interrogativwörter. */
export const GESCHLOSSENE_KLASSE = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'keines',
  'ich',
  'du',
  'er',
  'sie',
  'es',
  'wir',
  'ihr',
  'mich',
  'dich',
  'ihn',
  'ihm',
  'ihnen',
  'uns',
  'euch',
  'mir',
  'dir',
  'sich',
  'mein',
  'meine',
  'meinen',
  'meinem',
  'meiner',
  'meines',
  'dein',
  'deine',
  'deinen',
  'deinem',
  'deiner',
  'deines',
  'sein',
  'seine',
  'seinen',
  'seinem',
  'seiner',
  'seines',
  'unser',
  'unsere',
  'unseren',
  'unserem',
  'unserer',
  'unseres',
  'euer',
  'eure',
  'euren',
  'eurem',
  'eurer',
  'eures',
  'dieser',
  'diese',
  'dieses',
  'diesen',
  'diesem',
  'welcher',
  'welche',
  'welches',
  'welchen',
  'welchem',
  'wer',
  'was',
]);
/** Eigene Listen (Runde 1). Quellenbezug: Q-G01 (grammis) als Begriffsquelle; Einzelstellen in diesem Lauf nicht konsultiert. */
export const KONJUNKTIONALADVERB = new Set([
  'deshalb',
  'daher',
  'darum',
  'deswegen',
  'trotzdem',
  'dennoch',
  'jedoch',
  'außerdem',
  'folglich',
  'somit',
  'dagegen',
  'hingegen',
  'allerdings',
  'indessen',
  'stattdessen',
  'demnach',
  'zudem',
  'ferner',
]);
export const FOKUSPARTIKEL = new Set([
  'nur',
  'auch',
  'sogar',
  'selbst',
  'allein',
  'besonders',
  'gerade',
  'insbesondere',
]);
export const GRADPARTIKEL = new Set([
  'sehr',
  'ziemlich',
  'etwas',
  'recht',
  'ganz',
  'völlig',
  'fast',
  'beinahe',
  'äußerst',
  'überaus',
  'kaum',
]);
export const REZIPROKPRONOMEN = new Set(['einander']);
export const QUANTOR = new Set([
  'alle',
  'viele',
  'einige',
  'mehrere',
  'wenige',
  'manche',
  'jeder',
  'jede',
  'jedes',
  'beide',
  'sämtliche',
  'etliche',
  'zahlreiche',
]);
export const INITIALWORT = new Set(['ZDF', 'ARD', 'BRD', 'DDR', 'PKW', 'LKW', 'ADAC', 'EKG', 'DVD', 'EDV']);
export const KURZWORT = new Set(['Uni', 'Kita', 'Lok', 'Akku', 'Demo', 'Kino', 'Prof', 'Info', 'Foto', 'Auto']);
export const ORDINALZAHL =
  /^(erst|zweit|dritt|viert|fünft|sechst|siebt|acht|neunt|zehnt|elft|zwölft|zwanzigst|dreißigst|vierzigst|fünfzigst|sechzigst|siebzigst|achtzigst|neunzigst|hundertst|tausendst|millionst)(e|en|em|er|es)$/u;
export const PRONOMINALADVERB =
  /^(da|dar|wo|wor)(auf|an|ab|aus|bei|mit|nach|von|vor|zu|für|gegen|durch|über|unter|um|hinter|neben|zwischen|in|hinein|hinaus|hin|her)$/u;
export const RELATIVADVERB = new Set([
  'wo',
  'wohin',
  'woher',
  'wobei',
  'womit',
  'wodurch',
  'worin',
  'worauf',
  'woran',
  'wovon',
  'wofür',
  'wozu',
  'wonach',
  'woraus',
  'wovor',
]);
export const KORRELAT = new Set(['es', 'darauf', 'daran', 'darüber', 'dafür', 'darin', 'damit', 'dazu']);
export const RELATIVWORT = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'welcher',
  'welche',
  'welches',
  'welchen',
  'welchem',
  'wer',
  'was',
  'wo',
  'wohin',
  'woher',
]);
/** Suppletive Lemmata (05.37): Lemma mit Formen aus anderem Stamm (sein: war, gewesen; gut: besser). */
export const SUPPLETIV_LEMMA = new Set(['sein', 'gut', 'viel', 'gern', 'hoch']);
/** Funktionsverbgefüge (08.05): Nomen und Verb als Paar (Listenmerkmal, Stilmeldung gehört zu GL-5). */
export const FUNKTIONSVERBGEFUEGE = [
  ['abschied', 'nehmen'],
  ['frage', 'stellen'],
  ['verfügung', 'stellen'],
  ['bezug', 'nehmen'],
  ['auskunft', 'geben'],
  ['rechnung', 'tragen'],
  ['hilfe', 'leisten'],
  ['ausdruck', 'bringen'],
  ['betracht', 'ziehen'],
  ['entscheidung', 'treffen'],
  ['kenntnis', 'nehmen'],
  ['platz', 'nehmen'],
  ['antwort', 'geben'],
  ['vorschlag', 'machen'],
];

const KASUS_KURZ = ['NOM', 'GEN', 'DAT', 'AKK'];
function ersterVokal(s) {
  const m = /[aeiouäöü]/u.exec(s);
  return m ? m[0] : '';
}
function teilVon(an, si, wti) {
  return an.saetze[si].teile.findIndex((t) => t.woerter.includes(wti));
}
function kandidatAusTag(lemma, tag) {
  const { pos, features } = tagFeatures(tag);
  return {
    lemma,
    tag,
    pos,
    f: features,
    sem: tagMerkmale(tag),
    regionen: {},
    quelle: 'Lexikon, vollständig (geschlossene Klasse)',
    kennzeichen: 0,
  };
}
/** Endungen der Verblesarten eines Wortes (letzter Tagteil, z. B. NON, SFT); leer bei Nicht-Verben. */
function verbEndungen(lemma, morph) {
  return new Set(
    morph
      .lookup(lemma)
      .filter((e) => e.tag.startsWith('VER:'))
      .map((e) => e.tag.split(':').at(-1))
  );
}

/** Verbklassen (08.06–08.10) aus Präteritum (3. Sg.) und Partizip II der Synthese. Rückgabe: Liste oder null. */
export function verbklasse(lemma, morph, syn) {
  if (SUPPLETIV_LEMMA.has(lemma)) return ['suppletiv'];
  const enden = verbEndungen(lemma, morph);
  if (!enden.size) return null;
  const formen = (praefix) => menge([...enden].flatMap((x) => syn.forms(lemma, praefix + x)));
  const praet = formen('VER:3:SIN:PRT:');
  const part = formen('VER:PA2:');
  if (!praet.length || !part.length) return null;
  const p = praet[0].toLowerCase();
  const q = part[0].toLowerCase();
  const stamm = lemma.toLowerCase().replace(/(en|n)$/u, '');
  const wechsel = ersterVokal(stamm) !== ersterVokal(p.replace(/te$/u, ''));
  const schwach = p.endsWith('te') && q.startsWith('ge') && q.endsWith('t');
  const stark = !p.endsWith('te') && q.startsWith('ge') && q.endsWith('en');
  const labels = [];
  if (schwach && !wechsel) labels.push('regelmaessig', 'schwach');
  if (schwach && wechsel) labels.push('gemischt', 'unregelmaessig');
  if (stark) labels.push('stark', 'unregelmaessig');
  return labels.length ? labels : ['unbestimmt'];
}

/** Defektives Verb (08.19): keine Imperativform in der Synthese bei allen Verblesarten des Lemmas. */
export function defektivesVerb(lemma, morph, syn) {
  const enden = verbEndungen(lemma, morph);
  if (!enden.size) return null;
  return [...enden].every((x) => syn.forms(lemma, 'VER:IMP:SIN:' + x).length === 0);
}

/** Paradigma (05.38): alle Formen des Lemmas aus der Synthese (Verb: Verbtags; Nomen: Kasus und Numerus je Genus). */
export function paradigma(lemma, morph, syn) {
  const enden = verbEndungen(lemma, morph);
  if (enden.size) {
    const praefixe = [
      'VER:INF:',
      'VER:PA2:',
      'VER:IMP:SIN:',
      'VER:1:SIN:PRÄ:',
      'VER:2:SIN:PRÄ:',
      'VER:3:SIN:PRÄ:',
      'VER:1:PLU:PRÄ:',
      'VER:3:PLU:PRÄ:',
      'VER:1:SIN:PRT:',
      'VER:3:SIN:PRT:',
      'VER:1:PLU:PRT:',
      'VER:3:PLU:PRT:',
    ];
    return menge([...enden].flatMap((x) => praefixe.flatMap((t) => syn.forms(lemma, t + x))));
  }
  const genera = menge(
    morph
      .lookup(lemma)
      .filter((e) => e.tag.startsWith('SUB:'))
      .map((e) => e.tag.split(':')[3])
  );
  return menge(
    genera.flatMap((g) =>
      ['SIN', 'PLU'].flatMap((n) => KASUS_KURZ.flatMap((c) => syn.forms(lemma, `SUB:${c}:${n}:${g}`)))
    )
  );
}

/** Stammflexion (07.33): eine Form des Paradigmas enthält den Grundstamm nicht (Umlaut, Ablaut). null bei fehlender Synthese. */
export function stammflexion(lemma, morph, syn) {
  const verb = verbEndungen(lemma, morph).size > 0;
  const basis = verb ? lemma.toLowerCase().replace(/(en|n)$/u, '') : lemma.toLowerCase();
  const formen = paradigma(lemma, morph, syn).map((f) => f.toLowerCase());
  if (!formen.length) return null;
  return formen.some((f) => !f.includes(basis));
}

/** Singularetantum (07.37) und Pluraletantum (07.38): Lexikon nur mit einem Numerus und Synthese ohne den anderen. */
export function tantum(lemma, morph, syn) {
  const eintraege = morph.lookup(lemma).filter((e) => e.tag.startsWith('SUB:'));
  if (!eintraege.length) return null;
  const numerus = menge(eintraege.map((e) => e.tag.split(':')[2]));
  const genera = menge(eintraege.map((e) => e.tag.split(':')[3]));
  const formen = (n) => menge(genera.flatMap((g) => KASUS_KURZ.flatMap((c) => syn.forms(lemma, `SUB:${c}:${n}:${g}`))));
  if (numerus.length === 1 && numerus[0] === 'SIN' && !formen('PLU').length) return 'singularetantum';
  if (numerus.length === 1 && numerus[0] === 'PLU' && !formen('SIN').length) return 'pluraletantum';
  return null;
}

/**
 * Morphologische Einheiten nach Suffixliste und Infinitivendung (05.05, 05.07, 05.08, 05.09). Heuristik (likely):
 * Präfixe und Infixe werden nicht zerlegt; Komposita sind hier nicht erfasst (siehe kompositumZerlegung).
 */
export function morpheme(lemma, wortart) {
  const l = lemma.toLowerCase();
  const verb = wortart === 'VERB' || wortart === 'AUX' || wortart === 'MODAL';
  const suf = suffixKlasse(lemma);
  if (suf) {
    const w = l.slice(0, l.length - suf.length);
    return { morphem: [w, suf], wurzel: w, stamm: lemma, basis: [w] };
  }
  if (verb && /(en|n)$/u.test(l)) {
    const st = l.replace(/(en|n)$/u, '');
    return { morphem: [st, l.endsWith('en') ? 'en' : 'n'], wurzel: st, stamm: st, basis: null };
  }
  return { morphem: [l], wurzel: l, stamm: lemma, basis: null };
}

/** Relativadverb (06.40): wo-Form im Relativsatz (Verbletztstellung) oder nach einem Nomen; sonst interrogativ. */
export function relativadverb(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w || !RELATIVADVERB.has(w.text.toLowerCase())) return 'nein';
  const ci = teilVon(an, si, wti);
  const vg = verbgruppe(an, si, ci);
  if (vg.typ === 'VL') return 'relativ';
  if (ci > 0) {
    const davor = an.saetze[si].teile[ci - 1].woerter;
    const letztes = wortOf(an, davor[davor.length - 1]);
    if (letztes && letztes.kand.some((k) => k.pos === 'NOUN' || k.pos === 'PROPN')) return 'relativ';
  }
  return vg.typ === 'V1' || vg.typ === 'V2' ? 'interrogativ' : 'unbestimmt';
}

/** Proform (06.38): Pronomen (Wortart PRON) oder Pronominaladverb. */
export function proform(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w) return 'nein';
  return w.kand.some((k) => k.pos === 'PRON') || PRONOMINALADVERB.test(w.text.toLowerCase()) ? 'ja' : 'nein';
}

/** Relativattribut (10.35): Relativwort am Anfang eines Relativsatzes nach einem Nomen. Marker ist das Relativwort. */
export function relativattribut(an, si, wti) {
  const ci = teilVon(an, si, wti);
  if (ci <= 0) return 'nein';
  const teil = an.saetze[si].teile[ci];
  const erstes = wortOf(an, teil.woerter[0]);
  if (!erstes || !RELATIVWORT.has(erstes.text.toLowerCase())) return 'nein';
  if (verbgruppe(an, si, ci).finitum === null) return 'nein';
  const davor = an.saetze[si].teile[ci - 1].woerter;
  const letztes = wortOf(an, davor[davor.length - 1]);
  const nomen = !!letztes && letztes.kand.some((k) => k.pos === 'NOUN' || k.pos === 'PROPN');
  return nomen && teil.woerter[0] === wti ? 'ja' : 'nein';
}

/** Adverbialattribut (10.38): Adverb unmittelbar nach einer Nominalgruppe (keine Verbgruppe dazwischen). */
export function adverbialattribut(an, si, wti) {
  const ci = teilVon(an, si, wti);
  const gr = gruppen(an, si, ci);
  const idx = gr.findIndex((g) => g.tokens.includes(wti));
  return idx > 0 && gr[idx].typ === 'ADV' && gr[idx - 1].typ === 'NP' ? 'ja' : 'nein';
}

/** Optativ (09.07, likely): Satz mit Ausrufezeichen, Konjunktiv II als erstes finites Verb. */
export function optativ(an, si) {
  const s = an.saetze[si];
  if (s.terminal !== '!') return false;
  const w0 = wortOf(an, s.teile[0].woerter[0]);
  return !!w0 && w0.kand.some((k) => k.tag.startsWith('VER') && k.f.mood === 'subj2');
}

/** Korrelat (06.37): Verweiswort, dessen Satz einen dass-Satz oder eine zu-Infinitivgruppe nachfolgend hat. */
export function korrelat(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w || !KORRELAT.has(w.text.toLowerCase())) return 'nein';
  const s = an.saetze[si];
  const dass = s.teile.some((t) => t.woerter.some((id) => wortOf(an, id)?.kand.some((k) => k.lemma === 'dass')));
  const zu = s.teile.some((_, ci) => gruppen(an, si, ci).some((g) => g.infinitivgruppe));
  return dass || zu ? 'ja' : 'nein';
}

/** Finaladverbial (10.25): damit als Subjunktion (KON:UNT) und um vor zu-Infinitiv (KON:INF). */
export function finaladverbial(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w) return 'nein';
  const lower = w.text.toLowerCase();
  if (lower === 'damit' && w.kand.some((k) => k.tag === 'KON:UNT')) return 'ja';
  if (lower === 'um' && w.kand.some((k) => k.tag === 'KON:INF')) return 'ja';
  return 'nein';
}

/** Adverbial verwendetes Adjektiv (07.44, likely): prädikatives Adjektiv nach dem finiten Verb, ohne Kopula. */
export function adverbialesAdjektiv(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w || !w.kand.some((k) => k.pos === 'ADJ' && k.f.predicative === 'yes')) return 'nein';
  const ci = teilVon(an, si, wti);
  const vg = verbgruppe(an, si, ci);
  if (vg.finitum === null || vg.finitum > wti) return 'nein';
  const fin = wortOf(an, vg.finitum);
  const kopula = !!fin && fin.kand.some((k) => finit(k) && ['sein', 'werden', 'bleiben'].includes(k.lemma));
  return kopula ? 'nein' : 'ja';
}

/** Funktionsverbgefüge (08.05, Listenmerkmal): Verblemma und Nomen des Gefüges kommen im Satz vor. */
export function funktionsverb(an, si, wti) {
  const w = wortOf(an, wti);
  if (!w) return 'nein';
  const lemmen = new Set(w.kand.filter((k) => k.tag.startsWith('VER')).map((k) => k.lemma));
  const texte = an.saetze[si].teile
    .flatMap((t) => t.woerter.map((id) => wortOf(an, id)?.text.toLowerCase()))
    .filter(Boolean);
  return FUNKTIONSVERBGEFUEGE.some(([nomen, verb]) => lemmen.has(verb) && texte.includes(nomen)) ? 'ja' : 'nein';
}

/**
 * Schnittstelle zur eigenen Valenzliste (GL-4, Datei language-engine/orthos-grammar/data/valenz-eigen.json). Die Funktion
 * liest nichts; der Aufrufer lädt die Datei (ladeValenzEigen in tools/w7-gl-6a/pipeline.mjs). Rückgabe: { rektion, quelle,
 * status } oder null (Lemma nicht in der Liste; kein Raten). Belegt (Belege und sicherheit „sicher“): status „gesichert“,
 * rektion = Liste der Pflichtkasus (ohne Pflichtkasus: []). Unbelegt: status „kandidat“, rektion ['Kandidat'], kein Befund.
 * Altes Fixture-Format (eintraege[] mit rektion): status „fixture“.
 */
export function valenzSchnittstelle(eintraege, lemma) {
  if (!eintraege) return null;
  if (Array.isArray(eintraege.eintraege)) {
    const f = eintraege.eintraege.find((x) => x.lemma === lemma);
    return f ? { rektion: f.rektion, quelle: f.quelle, status: 'fixture' } : null;
  }
  if (!Array.isArray(eintraege.verben)) return null;
  const e = eintraege.verben.find((x) => x.lemma === lemma);
  if (!e) return null;
  const belegt = e.sicherheit === 'sicher' && Array.isArray(e.belege) && e.belege.length > 0;
  if (!belegt) return { rektion: ['Kandidat'], quelle: e.quelle ?? null, status: 'kandidat' };
  const pflicht = [...new Set((e.rahmen ?? []).flatMap((r) => r.pflicht ?? []))];
  return { rektion: pflicht, quelle: e.quelle ?? null, status: 'gesichert' };
}

// ---------------------------------------------------------------- Runde GL-6c (Abschnitte 11–20, GL-6c-Auftrag)
// Additiv, Kern unverändert. Jede eigene Liste trägt ihren Quellenbezug am Listenkopf (Q-G02 DEUGRA, Q-N01 RW2024).
// Heuristische Merkmale (Felder über Teilsätze, Koreferenz, Parenthese, Ellipse) tragen die Sicherheitsklasse likely.
export const GL6C_MERKMAL_VERSION = 'gl-6c-1';

/** Nebenordnende Bindewörter (11.11, 11.07). Q-G02 S. 69 (kopulativ, disjunktiv, restriktiv); „sondern“ eigene Ergänzung. */
export const NEBENORDNEND = new Set([
  'und',
  'oder',
  'aber',
  'jedoch',
  'sowohl',
  'weder',
  'noch',
  'entweder',
  'sondern',
]);
/** Unterordnende Bindewörter (11.12, 12.xx). Q-G02 S. 69, 85–89. „ob“, „sooft“, „wenngleich“: eigene Ergänzungen, Normbezug offen. */
export const UNTERORDNEND = new Set([
  'dass',
  'ob',
  'weil',
  'da',
  'wenn',
  'als',
  'wie',
  'während',
  'nachdem',
  'bevor',
  'bis',
  'seit',
  'seitdem',
  'sobald',
  'solange',
  'sooft',
  'falls',
  'sofern',
  'obwohl',
  'obgleich',
  'obschon',
  'wenngleich',
  'damit',
  'sodass',
  'indem',
  'wo',
  'woher',
  'wohin',
  'wohingegen',
  'soweit',
  'insofern',
  'insoweit',
]);
/** Adverbialtypen je Bindewort (12.05–12.14). Mehrere Typen = echte Mehrdeutigkeit. Q-G02 S. 69 (Gliederung), S. 85–89 (Einzeltypen). */
export const SATZTYP = new Map([
  ['als', ['temporal', 'modal']],
  ['wenn', ['konditional', 'temporal']],
  ['wie', ['modal']],
  ['während', ['temporal', 'adversativ']],
  ['nachdem', ['temporal']],
  ['bevor', ['temporal']],
  ['bis', ['temporal']],
  ['seit', ['temporal']],
  ['seitdem', ['temporal']],
  ['sobald', ['temporal']],
  ['solange', ['temporal']],
  ['sooft', ['temporal']],
  ['weil', ['kausal']],
  ['da', ['kausal']],
  ['sodass', ['konsekutiv']],
  ['falls', ['konditional']],
  ['sofern', ['konditional']],
  ['damit', ['final']],
  ['indem', ['modal']],
  ['obwohl', ['konzessiv']],
  ['obgleich', ['konzessiv']],
  ['obschon', ['konzessiv']],
  ['wenngleich', ['konzessiv']],
  ['wo', ['lokal']],
  ['woher', ['lokal']],
  ['wohin', ['lokal']],
  ['wohingegen', ['adversativ']],
  ['soweit', ['restriktiv']],
  ['insofern', ['restriktiv']],
  ['insoweit', ['restriktiv']],
]);
/** Fragewörter (11.18). Q-G02 S. 26 (fragende Fürwörter); wieso, weshalb, wozu, wieviel: eigene Ergänzungen. */
export const FRAGEWORT = new Set([
  'wer',
  'was',
  'wen',
  'wem',
  'wessen',
  'welche',
  'welcher',
  'welches',
  'welchen',
  'welchem',
  'wie',
  'wann',
  'wo',
  'wohin',
  'woher',
  'warum',
  'wieso',
  'weshalb',
  'wozu',
  'wieviel',
]);
/** Verben der Rede (12.18). Q-G02 S. 63 (indirekte Rede mit Konjunktiv I). Eigene Liste. */
export const REDEVERB = new Set([
  'sagen',
  'berichten',
  'behaupten',
  'erklären',
  'meinen',
  'fragen',
  'versichern',
  'mitteilen',
]);
/** Verben mit Objektsatz (12.04). Q-G02 S. 79 (Objekte), S. 84 (Gliedsätze). Eigene Liste. */
export const OBJEKTVERB = new Set([
  'sagen',
  'hoffen',
  'wissen',
  'glauben',
  'fragen',
  'meinen',
  'denken',
  'verstehen',
  'wünschen',
  'bedauern',
  'behaupten',
]);
/** Deixis-Wörter (16.33): persönliche Pronomen (Q-G02 S. 27) und temporale und lokale Adverbien (Q-G02 S. 80). */
export const DEIXIS = new Set(['ich', 'du', 'wir', 'ihr', 'hier', 'dort', 'jetzt', 'heute', 'gestern', 'morgen']);
/** Höflichkeitsformen der Anrede (16.35) mit großem Anfangsbuchstaben nach dem Satzanfang. Q-G02 S. 27 (Personalpronomen). */
const HOEFLICH = new Set(['sie', 'ihnen', 'ihr', 'ihre', 'ihrem', 'ihren', 'ihrer', 'ihres']);
/** Pronomen mit Genus-Bezug auf Nomen (17.03–17.06). Heuristik (likely): er = maskulin; sie = feminin oder Plural; es = neutrum. */
const PRON_GENUS = new Map([
  ['er', ['masc']],
  ['sie', ['fem', 'plur']],
  ['es', ['neut']],
]);
/** Ausrufe-Satzzeichen-Gegenstücke für Gliederungszeichen (14.02). Q-N01 § 75 E1: Doppelpunkt als grammatisches Gliederungszeichen. */
const GLIEDERUNG = new Set([',', ';', ':', '–', '-', '(', ')', '—']);

const tx = (an, ti) => an.text.slice(an.tokens[ti].start, an.tokens[ti].end);
const kp = (w, p) => !!w && w.kand.some((k) => k.pos === p);
const nomenW = (w) => !!w && w.kand.some((k) => k.pos === 'NOUN' || k.pos === 'PROPN');
const teilIdx = (an, si, ti) => an.saetze[si].teile.findIndex((t) => t.woerter.includes(ti));

/** Nebensatz-Verbgruppe (Verbletztstellung, auch Relativsatz): letztes finites Wort nach dem ersten Wort; davor infinite Teile. */
function nebenVerbgruppe(an, si, ci) {
  const ids = an.saetze[si].teile[ci].woerter;
  const ws = ids.map((id) => wortOf(an, id));
  if (ws.some((w) => !w)) return null;
  let fin = -1;
  ws.forEach((w, i) => {
    if (i > 0 && w.kand.some(finit)) fin = i;
  });
  if (fin < 0) return null;
  const nonfinit = [];
  ws.forEach((w, i) => {
    if (i > 0 && i < fin && w.kand.some(infinit)) nonfinit.push(ids[i]);
  });
  return { finitum: ids[fin], nonfinit, zu: ws.length };
}

/**
 * Art eines Teilsatzes (11.01–11.02, 12.01–12.23): hauptsatz, nebensatz, relativsatz, infinitivgruppe, ohne_finitum, unbestimmt.
 * Ein Teilsatz allein im Satz gilt als selbständiger Satz (Hauptsatz). Eingabe: Segmentierung (Teilsätze) und Lexik.
 */
export function teilsatzart(an, si, ci) {
  const teil = an.saetze[si].teile[ci];
  if (!teil || teil.woerter.length === 0) return 'unbestimmt';
  const ws = teil.woerter.map((id) => wortOf(an, id));
  if (ws.some((w) => !w)) return 'unbestimmt';
  const e = ws[0];
  const low = e.text.toLowerCase();
  const nv = nebenVerbgruppe(an, si, ci);
  const zuInf = ws.some(
    (w, i) =>
      w.kand.some((k) => k.f.verbForm === 'infzu') ||
      (w.text.toLowerCase() === 'zu' &&
        ws[i + 1] &&
        ws[i + 1].kand.some((k) => k.f.verbForm === 'inf' || k.f.verbForm === 'infzu'))
  );
  if (zuInf && (!nv || low === 'zu' || low === 'um' || e.kand.some((k) => k.f.verbForm === 'infzu')))
    return 'infinitivgruppe';
  const sub = e.kand.some((k) => k.pos === 'SCONJ') || UNTERORDNEND.has(low);
  if (an.saetze[si].teile.length === 1 && nv) return 'hauptsatz';
  // „so“ ist im Lexikon auch Subjunktion; als Einleitung eines Teilsatzes ist es hier Adverb (Schaltsatz, Parenthese).
  if (nv && low === 'so') return 'hauptsatz';
  if (nv && sub) return 'nebensatz';
  if (nv && ci > 0 && RELATIVWORT.has(low) && nv.finitum === teil.woerter[teil.woerter.length - 1]) {
    const davor = an.saetze[si].teile[ci - 1].woerter;
    if (nomenW(wortOf(an, davor[davor.length - 1]))) return 'relativsatz';
  }
  const vg = verbgruppe(an, si, ci);
  if (vg.typ === 'V1' || vg.typ === 'V2') return 'hauptsatz';
  if (vg.typ === 'VL') return 'nebensatz';
  if (vg.typ === 'ohne_finitum') return 'ohne_finitum';
  return 'unbestimmt';
}

/** Indizes der Hauptsatz-Teilsätze eines Satzes. */
function hauptsatzTeile(an, si) {
  return an.saetze[si].teile.map((_, i) => i).filter((i) => teilsatzart(an, si, i) === 'hauptsatz');
}

/** Lemma des finiten Verbs eines Teilsatzes (Hauptsatz-Verbgruppe), sonst null. */
function finitLemma(an, si, ci) {
  const vg = verbgruppe(an, si, ci);
  if (vg.finitum === null || vg.finitum === undefined) return null;
  const w = wortOf(an, vg.finitum);
  const k = w ? w.kand.find(finit) : undefined;
  return k ? k.lemma : null;
}

/** Nebenordnende Konjunktion im Hauptsatz, auf die ein finites Verb folgt (Satzreihe, Ellipse). Index oder -1. */
function nebenordnungInTeil(an, si, ci) {
  const ws = an.saetze[si].teile[ci].woerter.map((id) => wortOf(an, id));
  for (let j = 1; j < ws.length; j++) {
    const w = ws[j];
    if (!w || !(NEBENORDNEND.has(w.text.toLowerCase()) && (kp(w, 'CCONJ') || NEBENORDNEND.has(w.text.toLowerCase()))))
      continue;
    if (ws.slice(j + 1).some((x) => x && x.kand.some(finit))) return j;
  }
  return -1;
}

/** Satzaufbau: Teilsatzarten, Satzreihe, Satzgefüge, Anzahl der finiten Teilsätze. */
function satzaufbau(an, si) {
  const teile = an.saetze[si].teile;
  const arten = teile.map((_, ci) => teilsatzart(an, si, ci));
  const hs = arten.filter((a) => a === 'hauptsatz').length;
  const ns = arten.filter((a) => a === 'nebensatz' || a === 'relativsatz').length;
  const koord = arten.some((a, ci) => a === 'hauptsatz' && nebenordnungInTeil(an, si, ci) >= 0);
  return {
    arten,
    hs,
    ns,
    koord,
    satzreihe: hs >= 2 || koord,
    satzgefuege: hs >= 1 && ns >= 1,
    finit: hs + ns + (koord ? 1 : 0),
  };
}

/** Satzkomplexität (11.05–11.08): Liste aus einfach, zusammengesetzt, satzreihe, satzgefuege. */
export function satzkomplexitaet(an, si) {
  const a = satzaufbau(an, si);
  const out = [];
  if (a.finit === 1) out.push('einfach');
  if (a.finit >= 2) out.push('zusammengesetzt');
  if (a.satzreihe) out.push('satzreihe');
  if (a.satzgefuege) out.push('satzgefuege');
  return out;
}

/** Parataxe (11.09): nebengeordnete Hauptsätze (Satzreihe). */
export function parataxe(an, si) {
  return satzaufbau(an, si).satzreihe ? 'ja' : 'nein';
}

/** Hypotaxe (11.10): mindestens ein Neben- oder Relativsatz ist einem Hauptsatz untergeordnet. */
export function hypotaxe(an, si) {
  return satzaufbau(an, si).ns > 0 ? 'ja' : 'nein';
}

/** Verschachtelung (11.14, likely): zwei Neben- oder Relativsätze unmittelbar hintereinander. */
export function verschachtelung(an, si) {
  const arten = satzaufbau(an, si).arten;
  const n = arten.some(
    (a, i) =>
      (a === 'nebensatz' || a === 'relativsatz') && (arten[i + 1] === 'nebensatz' || arten[i + 1] === 'relativsatz')
  );
  return n ? 'ja' : 'nein';
}

/** Art eines Wortes im Teilsatz: Ein- oder Ausleiter eines Nebensatzes, Konjunktion, Verbfelder (11.11–11.12). */
export function koordination(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'nein';
  return NEBENORDNEND.has(w.text.toLowerCase()) && (kp(w, 'CCONJ') || NEBENORDNEND.has(w.text.toLowerCase()))
    ? 'ja'
    : 'nein';
}

/** Unterordnung (11.12): Wort leitet einen Neben- oder Relativsatz ein. */
export function subordination(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const art = teilsatzart(an, si, ci);
  if ((art === 'nebensatz' || art === 'relativsatz') && an.saetze[si].teile[ci].woerter[0] === ti) return 'ja';
  return 'nein';
}

/** Stellung eines Teilsatzes zum Matrixsatz (11.13, 11.31): vorfeld, mittelfeld (eingebettet), nachfeld, null. */
export function stellungVon(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return null;
  const teile = an.saetze[si].teile;
  const art = teilsatzart(an, si, ci);
  if (art !== 'nebensatz' && art !== 'relativsatz') return null;
  const spaeter = teile.some((_, j) => j > ci && teilsatzart(an, si, j) === 'hauptsatz');
  const vorher = ci > 0 && ['hauptsatz', 'ohne_finitum'].includes(teilsatzart(an, si, ci - 1));
  if (ci === 0 && spaeter) return 'vorfeld';
  if (ci > 0 && spaeter && vorher) return 'mittelfeld';
  if (ci > 0) return 'nachfeld';
  return null;
}

/** Einbettung (11.13, likely): ein Nebensatz steht zwischen zwei Teilen des Matrixsatzes (Zwischensatz). */
export function einbettung(an, si, ti) {
  return stellungVon(an, si, ti) === 'mittelfeld' ? 'ja' : 'nein';
}

/** Feld eines Wortes (11.25–11.30, 13.29, 13.30): vorfeld, linke-klammer, mittelfeld, rechte-klammer, konjunktor, null. */
export function feldVon(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return null;
  const teil = an.saetze[si].teile[ci];
  const w = wortOf(an, ti);
  if (!w) return null;
  const art = teilsatzart(an, si, ci);
  if (art === 'hauptsatz') {
    const vg = verbgruppe(an, si, ci);
    if (vg.typ !== 'V1' && vg.typ !== 'V2') return null;
    if (ti === vg.finitum) return 'linke-klammer';
    if (vg.rechteKlammer.includes(ti)) return 'rechte-klammer';
    if (vg.vorfeld.includes(ti)) return kp(w, 'CCONJ') ? 'konjunktor' : 'vorfeld';
    if (vg.mittelfeld.includes(ti)) return 'mittelfeld';
    return null;
  }
  if (art === 'nebensatz' || art === 'relativsatz') {
    const nv = nebenVerbgruppe(an, si, ci);
    if (!nv) return null;
    if (ti === nv.finitum) return 'rechte-klammer';
    if (teil.woerter[0] === ti) return 'linke-klammer';
    if (nv.nonfinit.includes(ti)) return 'rechte-klammer';
    return 'mittelfeld';
  }
  return null;
}

/** Linke oder rechte Satzklammer (11.25, 11.27, 11.28): true, wenn der Teilsatz eine geschlossene Klammer bildet. */
export function satzklammer(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const feld = feldVon(an, si, ti);
  if (feld !== 'linke-klammer' && feld !== 'rechte-klammer') return 'nein';
  const art = teilsatzart(an, si, ci);
  if (art === 'nebensatz' || art === 'relativsatz') return 'ja';
  const vg = verbgruppe(an, si, ci);
  return vg.rechteKlammer.length > 0 ? 'ja' : 'nein';
}

/** Verbalklammer (11.26): Verbwort (finit oder infinit) in einer geschlossenen Klammer. */
export function verbalklammer(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const art = teilsatzart(an, si, ci);
  if (art === 'nebensatz' || art === 'relativsatz') {
    const nv = nebenVerbgruppe(an, si, ci);
    return nv && (ti === nv.finitum || nv.nonfinit.includes(ti)) ? 'ja' : 'nein';
  }
  const vg = verbgruppe(an, si, ci);
  const verbwort = ti === vg.finitum || vg.nonfinit.includes(ti);
  return verbwort && vg.rechteKlammer.length > 0 ? 'ja' : 'nein';
}

/** Subjekt-Wort eines Hauptsatzes: Nominativ-Pronomen oder Kopf einer Nominalgruppe im Nominativ (11.34). */
function istSubjektWort(an, si, ci, ti) {
  const w = wortOf(an, ti);
  if (!w) return false;
  if (kp(w, 'PRON') && w.kand.some((k) => k.f.case === 'nom')) return true;
  return subjektKandidaten(an, si, ci).includes(ti);
}

/** Kasuslesarten einer Nominalgruppe als Liste (String oder Array aus numerischer Kasusanalyse). */
const kasusListe = (np) =>
  np && np.kasus !== null && np.kasus !== undefined ? (Array.isArray(np.kasus) ? np.kasus : [np.kasus]) : [];

/**
 * Satzgliedtyp eines Wortes unabhängig vom Feld: subjekt, objekt, adverbial oder sonst (11.32, 11.33, 13.31).
 * Subjekt: Nominativ-Pronomen oder Nominalgruppe mit Nominativ vor dem finiten Verb (V2). Objekt: Nominalgruppe mit
 * Akkusativ, Dativ oder Genitiv, wenn vor dem finiten Verb bereits ein Subjekt steht oder der Kasus eindeutig ist (likely).
 */
function satzgliedTyp(an, si, ci, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'sonst';
  const vg = verbgruppe(an, si, ci);
  const fin = vg.finitum !== null && vg.finitum !== undefined ? vg.finitum : -1;
  if (kp(w, 'PRON') && !kp(w, 'DET')) {
    const k = w.kand.find((c) => c.f.case);
    if (k && k.f.case === 'nom') return 'subjekt';
    if (k && ['acc', 'dat', 'gen'].includes(k.f.case)) return 'objekt';
  }
  const gr = gruppen(an, si, ci).find((g) => g.tokens.includes(ti));
  if (!gr) return 'sonst';
  if (gr.typ === 'PP' || gr.typ === 'ADV') return 'adverbial';
  if (gr.typ === 'NP') {
    const kas = kasusListe(gr.np);
    const vorDemVerb = fin >= 0 && gr.kopf !== null && gr.kopf < fin;
    if (vorDemVerb && (subjektKandidaten(an, si, ci).includes(gr.kopf) || kas.includes('nom'))) return 'subjekt';
    const subjektDavor = an.saetze[si].teile[ci].woerter.some(
      (id) => id < fin && wortOf(an, id)?.kand.some((k) => k.f.case === 'nom' && k.pos === 'PRON')
    );
    if (kas.length && kas.every((c) => ['acc', 'dat', 'gen'].includes(c))) return 'objekt';
    if (
      !vorDemVerb &&
      kas.some((c) => ['acc', 'dat', 'gen'].includes(c)) &&
      (subjektDavor || (fin >= 0 && gr.kopf > fin))
    )
      return 'objekt';
  }
  return 'sonst';
}

/** Vorfeldbesetzung (11.32): Satzglied im Vorfeld: subjekt, objekt, adverbial, sonst; null außerhalb des Vorfelds. */
export function vorfeldbesetzung(an, si, ti) {
  if (feldVon(an, si, ti) !== 'vorfeld') return null;
  return satzgliedTyp(an, si, teilIdx(an, si, ti), ti);
}

/** Vergleichskonstruktion (12.26): als/wie in einem Satz mit Komparativ. */
export function vergleichskonstruktion(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w || !['als', 'wie'].includes(w.text.toLowerCase())) return 'nein';
  const kom = an.saetze[si].teile.some((t) =>
    t.woerter.some((id) => {
      const x = wortOf(an, id);
      return !!x && x.kand.some((k) => k.f.degree === 'cmp');
    })
  );
  return kom ? 'ja' : 'nein';
}

/** Linksversetzung (11.36, likely): Satzglied ohne Finitum vor Komma; der folgende Hauptsatz beginnt mit einem Pronomen oder Artikel. */
export function linksversetzung(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0 || ci + 1 >= an.saetze[si].teile.length) return 'nein';
  if (teilsatzart(an, si, ci) !== 'ohne_finitum' || an.saetze[si].teile[ci].grenze !== 'comma') return 'nein';
  if (teilsatzart(an, si, ci + 1) !== 'hauptsatz') return 'nein';
  const pw = wortOf(an, an.saetze[si].teile[ci + 1].woerter[0]);
  return pw && (kp(pw, 'PRON') || kp(pw, 'DET')) ? 'ja' : 'nein';
}

/** Rechtsversetzung (11.37, likely): Nachtrag nach Komma am Satzende, im Hauptsatz davor ein Pronomen mit dem Kasus der Nominalgruppe. */
export function rechtsversetzung(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci <= 0) return 'nein';
  if (teilsatzart(an, si, ci) !== 'ohne_finitum' || an.saetze[si].teile[ci - 1].grenze !== 'comma') return 'nein';
  if (teilsatzart(an, si, ci - 1) !== 'hauptsatz') return 'nein';
  const np = gruppen(an, si, ci).find((g) => g.typ === 'NP' && g.np && typeof g.np.kasus === 'string');
  if (!np) return 'nein';
  const pron = an.saetze[si].teile[ci - 1].woerter
    .map((id) => wortOf(an, id))
    .some((w) => w && kp(w, 'PRON') && w.kand.some((k) => k.f.case === np.np.kasus && np.np.kasus !== 'nom'));
  return pron ? 'ja' : 'nein';
}

/** Nachtrag (11.38, likely): Satzglied ohne Finitum nach Komma hinter einem Hauptsatz, kein Versetzungsbezug. */
export function nachtrag(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci <= 0) return 'nein';
  if (teilsatzart(an, si, ci) !== 'ohne_finitum' || an.saetze[si].teile[ci - 1].grenze !== 'comma') return 'nein';
  if (teilsatzart(an, si, ci - 1) !== 'hauptsatz') return 'nein';
  return rechtsversetzung(an, si, ti) === 'ja' ? 'nein' : 'ja';
}

/** Parenthese (11.39, likely): Hauptsatz zwischen Kommata innerhalb eines Satzes mit Fortsetzung. */
export function parenthese(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  const n = an.saetze[si].teile.length;
  if (ci <= 0 || ci >= n - 1) return 'nein';
  if (teilsatzart(an, si, ci - 1) !== 'hauptsatz') return 'nein';
  if (an.saetze[si].teile[ci - 1].grenze !== 'comma' || an.saetze[si].teile[ci].grenze !== 'comma') return 'nein';
  const erster = wortOf(an, an.saetze[si].teile[ci].woerter[0]);
  const einleiter =
    erster && (SATZTYP.has(erster.text.toLowerCase()) || ['dass', 'ob'].includes(erster.text.toLowerCase()));
  const hatFinitum = nebenVerbgruppe(an, si, ci) !== null || verbgruppe(an, si, ci).finitum !== null;
  if (!hatFinitum) return 'nein';
  return teilsatzart(an, si, ci) === 'hauptsatz' || !einleiter ? 'ja' : 'nein';
}

/** Ellipse (11.40, likely): nach einer nebenordnenden Konjunktion folgt kein finites Verb mehr (ausgelassenes Verb). */
export function ellipse(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0 || teilsatzart(an, si, ci) !== 'hauptsatz') return 'nein';
  const woerter = an.saetze[si].teile[ci].woerter;
  const ws = woerter.map((id) => wortOf(an, id));
  const j = ws.findIndex((w, i) => i > 0 && w && kp(w, 'CCONJ') && NEBENORDNEND.has(w.text.toLowerCase()));
  if (j < 0) return 'nein';
  if (ws.slice(j + 1).some((x) => x && x.kand.some(finit))) return 'nein';
  return woerter.indexOf(ti) > j ? 'ja' : 'nein';
}

/** Referenzkette (17.07): Wort ist Teil einer Verweiskette (Pronomen mit Antezedens oder Antezedens). */
export function referenzkette(an, ti) {
  return anapher(an, ti) === 'ja' || antezedens(an, ti) === 'ja' ? 'ja' : 'nein';
}

/** Topikalisierung (11.33, likely): Vorfeld besetzt mit einem Satzglied, das nicht das Subjekt ist. */
export function topikalisiert(an, si, ti) {
  const v = vorfeldbesetzung(an, si, ti);
  return v === 'adverbial' || v === 'objekt' ? 'ja' : 'nein';
}

/** Inversion (11.34): Subjekt steht nach dem finiten Verb im Hauptsatz (Vorfeld besetzt durch ein anderes Satzglied). */
export function inversion(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0 || teilsatzart(an, si, ci) !== 'hauptsatz') return 'nein';
  const vg = verbgruppe(an, si, ci);
  if (vg.finitum === null || vg.finitum === undefined) return 'nein';
  return istSubjektWort(an, si, ci, ti) && ti > vg.finitum ? 'ja' : 'nein';
}

/** Ausklammerung (11.35, likely): Satzglied oder Nebensatz nach der rechten Satzklammer des Matrixsatzes. */
export function ausklammerung(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  if (stellungVon(an, si, ti) === 'nachfeld') return 'ja';
  if (teilsatzart(an, si, ci) === 'hauptsatz') {
    const vg = verbgruppe(an, si, ci);
    if (vg.rechteKlammer.length && ti > Math.max(...vg.rechteKlammer)) return 'ja';
  }
  return 'nein';
}

/** Satzbauplan (13.31): Folge der Satzglieder S (Subjekt), P (Prädikat, einmal je Teilsatz), O (Objekt), A (Adverbial), N (Nebensatz). */
export function satzbauplan(an, si) {
  const symbole = [];
  an.saetze[si].teile.forEach((teil, ci) => {
    const art = teilsatzart(an, si, ci);
    if (art === 'nebensatz' || art === 'relativsatz') {
      symbole.push('N');
      return;
    }
    let pDa = false;
    const vg = verbgruppe(an, si, ci);
    teil.woerter.forEach((ti) => {
      const w = wortOf(an, ti);
      if (!w) return;
      if (vg.finitum !== null && [vg.finitum, ...vg.nonfinit, ...vg.zus].includes(ti)) {
        if (!pDa) {
          symbole.push('P');
          pDa = true;
        }
        return;
      }
      const typ = satzgliedTyp(an, si, ci, ti);
      if (typ === 'subjekt') symbole.push('S');
      else if (typ === 'objekt') symbole.push('O');
      else if (typ === 'adverbial') symbole.push('A');
    });
  });
  return symbole.filter((s, i) => s !== symbole[i - 1]).join('');
}

/** Typ eines Nebensatzes je Einleitewort (12.01–12.16, 12.18 ff.): Liste; leer für Wörter außerhalb der Einleitung. */
export function nebensatztyp(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return [];
  const teil = an.saetze[si].teile[ci];
  const w = wortOf(an, ti);
  if (!w) return [];
  const art = teilsatzart(an, si, ci);
  if (art === 'relativsatz') return teil.woerter[0] === ti ? ['relativsatz', 'attributsatz'] : [];
  if (art === 'infinitivgruppe') return teil.woerter[0] === ti && w.text.toLowerCase() === 'um' ? ['final'] : [];
  if (art !== 'nebensatz' || teil.woerter[0] !== ti) return [];
  const low = w.text.toLowerCase();
  const typen = [...(SATZTYP.get(low) ?? [])];
  const matrix = hauptsatzTeile(an, si).filter((i) => i !== ci);
  const matrixWoerter = matrix.flatMap((i) =>
    an.saetze[si].teile[i].woerter.map((id) => wortOf(an, id)).filter(Boolean)
  );
  if (low === 'dass' || low === 'ob') {
    if (low === 'dass' && matrixWoerter.some((x) => x.text.toLowerCase() === 'so')) return ['konsekutiv'];
    if (ci === 0 && hauptsatzTeile(an, si).some((i) => i > ci)) return ['subjektsatz'];
    const lemma = matrix.map((i) => finitLemma(an, si, i)).find((l) => l && OBJEKTVERB.has(l));
    return lemma ? ['objektsatz'] : ['gliedsatz-offen'];
  }
  if ((low === 'als' || low === 'wie') && matrixWoerter.some((x) => x.kand.some((k) => k.f.degree === 'cmp')))
    typen.push('komparativ');
  return typen.length ? typen : ['unbestimmt'];
}

/** Partizipialkonstruktion (12.24): Partizip am Anfang eines Teilsatzes. */
export function partizipialkonstruktion(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const w = wortOf(an, ti);
  if (!w || an.saetze[si].teile[ci].woerter[0] !== ti) return 'nein';
  return w.kand.some((k) => k.f.verbForm === 'part1' || k.f.verbForm === 'part2') ? 'ja' : 'nein';
}

/** Satzwertige Infinitivgruppe (12.21), Satzwertigkeit (12.22) und Infinitivsatz (12.23): zu-Infinitivgruppe im Satz. */
export function infinitivgruppeWort(an, si, ti, modus = 'gruppe') {
  const ci = teilIdx(an, si, ti);
  if (ci < 0 || teilsatzart(an, si, ci) !== 'infinitivgruppe') return 'nein';
  const komma = ci > 0 && an.saetze[si].teile[ci - 1].grenze === 'comma';
  if (modus === 'gruppe') return 'ja';
  if (modus === 'satzwertig') return komma ? 'ja' : 'nein';
  return komma ? 'infinitivsatz' : 'nein';
}

/** Kommaentscheidung vor einem Infinitiv (14.10, RW2024 § 73 E2): nicht erweitert = fakultativ; erweitert = obligatorisch. */
export function kommaFakultativ(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return null;
  if (teilsatzart(an, si, ci) !== 'infinitivgruppe') return null;
  if (!(ci > 0 && an.saetze[si].teile[ci - 1].grenze === 'comma')) return 'nein';
  const ws = an.saetze[si].teile[ci].woerter.map((id) => wortOf(an, id));
  const nichtErweitert =
    ws.length <= 2 &&
    ws.every(
      (w) => w.text.toLowerCase() === 'zu' || w.kand.some((k) => k.f.verbForm === 'inf' || k.f.verbForm === 'infzu')
    );
  return nichtErweitert ? 'fakultativ' : 'obligatorisch';
}

/** Komma an der Teilsatzgrenze (14.08): der Teilsatz des Wortes endet vor einem Komma. */
export function kommaGrenze(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  return an.saetze[si].teile[ci].grenze === 'comma' ? 'ja' : 'nein';
}

/** Antezedens eines Pronomens (17.03–17.06, Heuristik likely): nächstes passendes Nomen davor (Genus/Numerus). */
export function antezedensVon(an, ti) {
  const w = wortOf(an, ti);
  const genus = w && kp(w, 'PRON') ? PRON_GENUS.get(w.text.toLowerCase()) : undefined;
  if (!genus) return null;
  const ids = [...an.woerter.keys()].filter((id) => id < ti).sort((a, b) => b - a);
  for (const id of ids) {
    const n = wortOf(an, id);
    if (!n) continue;
    const passt = n.kand.some(
      (k) =>
        (k.pos === 'NOUN' || k.pos === 'PROPN') &&
        (genus.includes(k.f.gender) || (k.f.number === 'plur' && genus.includes('plur')))
    );
    if (passt) return { ti: id, text: n.text };
  }
  return null;
}

/** Katapher (17.04, likely): Pronomen mit passendem Nomen erst nach ihm und ohne Antezedens davor. */
export function katapher(an, ti) {
  if (antezedensVon(an, ti)) return 'nein';
  const w = wortOf(an, ti);
  const genus = w && kp(w, 'PRON') ? PRON_GENUS.get(w.text.toLowerCase()) : undefined;
  if (!genus) return 'nein';
  const danach = [...an.woerter.keys()].filter((id) => id > ti).sort((a, b) => a - b);
  return danach.some((id) => wortOf(an, id).kand.some((k) => k.pos === 'NOUN' && genus.includes(k.f.gender)))
    ? 'ja'
    : 'nein';
}

/** Anapher (17.03): Pronomen mit Antezedens davor. */
export function anapher(an, ti) {
  return antezedensVon(an, ti) ? 'ja' : 'nein';
}

/** Antezedens (17.06): Nomen, auf das später ein passendes Pronomen verweist. */
export function antezedens(an, ti) {
  const w = wortOf(an, ti);
  if (!w || !nomenW(w)) return 'nein';
  const spaetere = [...an.woerter.keys()].filter((id) => id > ti);
  return spaetere.some((id) => antezedensVon(an, id)?.ti === ti) ? 'ja' : 'nein';
}

/** Koreferenz (16.04, 17.05): Text des Antezedens eines Pronomens, sonst null. */
export function koreferenz(an, ti) {
  return antezedensVon(an, ti)?.text ?? null;
}

/** Diskursreferent (17.08): Nominalgruppe mit unbestimmtem Artikel (Einführung im Diskurs). */
export function diskursreferent(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const gr = gruppen(an, si, ci).find((g) => g.kopf === ti && g.typ === 'NP');
  if (!gr || gr.det === null || gr.det === undefined) return 'nein';
  const det = wortOf(an, gr.det);
  return det && det.kand.some((k) => k.f.definite === 'ind') ? 'ja' : 'nein';
}

/** Kohäsion (17.01, Analysegrundlage): Verweis auf einen Vorsatz-Antezedens oder Konnektor. */
export function kohaesion(an, si, ti) {
  if (konnektor(an, ti) === 'ja') return 'ja';
  const a = antezedensVon(an, ti);
  if (!a) return 'nein';
  return satzIdx(an, a.ti) !== satzIdx(an, ti) ? 'ja' : 'nein';
}

/** Satzindex eines Tokens. */
export function satzIdx(an, ti) {
  return an.saetze.findIndex((s) => ti >= s.tokStart && ti < s.tokEnd);
}

/** Konnektor (17.02, Analysegrundlage für Kohärenz): Konjunktionaladverb oder nebenordnendes Bindewort. */
export function konnektor(an, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'nein';
  const low = w.text.toLowerCase();
  return KONJUNKTIONALADVERB.has(low) || NEBENORDNEND.has(low) ? 'ja' : 'nein';
}

/** Thema (17.10, 17.13, likely): Satzglied im Vorfeld eines Hauptsatzes, das nicht Konjunktor ist. */
export function thema(an, si, ti) {
  const f = feldVon(an, si, ti);
  return f === 'vorfeld' ? 'ja' : 'nein';
}

/** Rhema (17.11, likely): Wort nach dem finiten Verb im Hauptsatz (Mittelfeld oder rechte Klammer). */
export function rhema(an, si, ti) {
  const f = feldVon(an, si, ti);
  return f === 'mittelfeld' || f === 'rechte-klammer' ? 'ja' : 'nein';
}

/** Fokus (17.12, likely): Wort unmittelbar hinter einer Fokuspartikel. */
export function fokus(an, si, ti) {
  const ws = an.saetze[si].teile.flatMap((t) => t.woerter);
  const i = ws.indexOf(ti);
  if (i <= 0) return 'nein';
  const davor = wortOf(an, ws[i - 1]);
  return davor && FOKUSPARTIKEL.has(davor.text.toLowerCase()) ? 'ja' : 'nein';
}

/** Informationsstruktur (17.09): thema, rhema oder kein Wert. */
export function informationsstruktur(an, si, ti) {
  if (thema(an, si, ti) === 'ja') return 'thema';
  if (rhema(an, si, ti) === 'ja') return 'rhema';
  return 'kein';
}

/** Erzählperspektive (17.35, Heuristik): erste oder dritte Person aus Pronomen und finitem Verb. */
export function erzaehlperspektive(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w) return null;
  const low = w.text.toLowerCase();
  if (kp(w, 'PRON') && ['ich', 'wir'].includes(low)) return 'erste-person';
  if (kp(w, 'PRON') && ['er', 'sie', 'es'].includes(low) && !w.kand.some((k) => k.f.person === 1))
    return 'dritte-person';
  const fin = w.kand.find(finit);
  if (fin && fin.f.person === 1) return 'erste-person';
  if (fin && fin.f.person === 3) return 'dritte-person';
  return null;
}

/** Wort innerhalb einer direkten Rede (17.32): Zeichenposition im Anführungszeichen-Segment. */
export function figurenrede(an, ti, dialoge) {
  const p = an.tokens[ti].start;
  return dialoge.some((d) => p >= d.quoteStart && p < d.quoteEnd) ? 'ja' : 'nein';
}

/** Redeeinleitung (14.35): Trägersatz vor der angeführten Einheit. */
export function redeeinleitung(an, ti, dialoge) {
  const p = an.tokens[ti].start;
  return dialoge.some((d) => p < d.quoteStart && p >= d.carrierStart) ? 'ja' : 'nein';
}

/** Begleitsatz (14.34): Trägersatz nach der angeführten Einheit. */
export function begleitsatz(an, ti, dialoge) {
  const p = an.tokens[ti].start;
  return dialoge.some((d) => p >= d.quoteEnd && p < d.carrierEnd) ? 'ja' : 'nein';
}

/** Höflichkeitsform (16.35): Pronomen der Anrede mit großem Anfangsbuchstaben außerhalb des Satzanfangs. */
export function hoeflichkeitsform(an, ti) {
  const w = wortOf(an, ti);
  if (!w || !kp(w, 'PRON') || !HOEFLICH.has(w.text.toLowerCase())) return 'nein';
  const si = satzIdx(an, ti);
  const erster = an.saetze[si].teile[0]?.woerter[0];
  return w.text[0] === w.text[0].toUpperCase() && w.text[0] !== w.text[0].toLowerCase() && erster !== ti
    ? 'ja'
    : 'nein';
}

/** Deixis (16.33, Wortliste aus Q-G02 S. 27 und S. 80). */
export function deixis(an, ti) {
  const w = wortOf(an, ti);
  return w && DEIXIS.has(w.text.toLowerCase()) ? 'ja' : 'nein';
}

/** Sprechakt (16.32, Heuristik über Satzart): Aussage, Frage, Aufforderung, Ausruf, Wunsch. */
export function sprechakt(an, si) {
  if (optativ(an, si)) return 'Wunsch';
  const art = satzart(an, si);
  if (art === 'deklarativ') return 'Aussage';
  if (['entscheidungsfrage', 'ergaenzungsfrage', 'interrogativ'].includes(art)) return 'Frage';
  if (art === 'imperativ') return 'Aufforderung';
  if (art === 'exklamativ') return 'Ausruf';
  return 'unbestimmt';
}

/** Satzart für Interrogativsatz (11.16): Fragesatz mit beliebigem Fragetyp. */
export function fragesatz(an, si) {
  return ['entscheidungsfrage', 'ergaenzungsfrage', 'interrogativ'].includes(satzart(an, si)) ? 'ja' : 'nein';
}

/** Konjunktiv I der indirekten Rede (12.18, Q-G02 S. 63): Konjunktiv I im Teilsatz, Verb der Rede im Satz. */
export function indirekteRede(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w || !w.kand.some((k) => finit(k) && k.f.mood === 'subj1')) return 'nein';
  const redeVerb = an.saetze[si].teile.some((_, ci) => {
    const vg = verbgruppe(an, si, ci);
    if (vg.finitum === null || vg.finitum === undefined) return false;
    const fw = wortOf(an, vg.finitum);
    return !!fw && fw.kand.some((k) => finit(k) && REDEVERB.has(k.lemma));
  });
  return redeVerb ? 'ja' : 'nein';
}

/** Kongruenz Verb–Subjekt (13.01): Numerus des finiten Verbs stimmt mit dem Subjekt davor überein; null ohne Subjekt. */
export function kongruenz(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return null;
  const vg = verbgruppe(an, si, ci);
  if (vg.typ !== 'V2' && vg.typ !== 'V1') return null;
  if (vg.finitum !== ti) return null;
  const w = wortOf(an, ti);
  const verbNum = menge(w.kand.filter(finit).map((k) => k.f.number));
  if (verbNum.length !== 1) return null;
  const vorher = an.saetze[si].teile[ci].woerter.filter((id) => id < ti);
  const gr = gruppen(an, si, ci).find(
    (g) => g.typ === 'NP' && g.kopf !== null && g.kopf < ti && g.np && kasusListe(g.np).includes('nom')
  );
  let subjNum = null;
  if (gr && gr.np.numerus) subjNum = gr.np.numerus;
  const pron = vorher
    .map((id) => wortOf(an, id))
    .find((x) => x && kp(x, 'PRON') && x.kand.some((k) => k.f.case === 'nom'));
  if (subjNum === null && pron) subjNum = menge(pron.kand.map((k) => k.f.number))[0] ?? null;
  if (subjNum === null || Array.isArray(subjNum)) return null;
  return subjNum === verbNum[0] ? 'ja' : 'nein';
}

/** Merkmalsstruktur (13.22): Merkmal=Wert-Paare der Lesarten eines Wortes. */
export function merkmalsstruktur(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w) return [];
  const paare = [];
  for (const k of w.kand) {
    for (const [name, wert] of [
      ['kasus', k.f.case],
      ['numerus', k.f.number],
      ['genus', k.f.gender],
      ['person', k.f.person],
      ['tempus', k.f.tense],
      ['modus', k.f.mood],
    ]) {
      if (wert !== undefined) paare.push(`${name}=${wert}`);
    }
  }
  return [...new Set(paare)].sort();
}

/** Rektion einer Präposition (13.06): Kasus, den die Präposition regiert (aus dem Lexikon-Tag). */
export function rektion(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w) return null;
  const kasus = [...new Set(w.kand.flatMap((k) => k.f.governedCases ?? []))];
  return kasus.length ? kasus : null;
}

/** Disambiguierung über den Kasus eines Nominalkerns (13.24, 19.16): ein Wert trotz mehrerer Kasuslesarten. */
export function disambiguierung(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w || !nomenW(w)) return 'nein';
  const kasusLesarten = menge(w.kand.map((k) => k.f.case));
  if (kasusLesarten.length < 2) return 'nein';
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return 'nein';
  const gr = gruppen(an, si, ci).find((g) => g.kopf === ti && g.np);
  return gr && typeof gr.np.kasus === 'string' ? 'ja' : 'nein';
}

/** Morphosyntaktische Disambiguierung (13.26): Wortart einer mehrdeutigen Form nach dem Folgewort (Artikel vor Nomen). */
export function wortartDisambig(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w || menge(w.kand.map((k) => k.pos)).length < 2) return 'nein';
  const folge = wortOf(
    an,
    an.saetze[si].teile.flatMap((t) => t.woerter)[an.saetze[si].teile.flatMap((t) => t.woerter).indexOf(ti) + 1]
  );
  return folge && (nomenW(folge) || kp(folge, 'ADJ')) ? 'ja' : 'nein';
}

/** Syntaktische Disambiguierung (13.27): Einleitewort mit mehreren Lesarten, dessen Teilsatzrolle feststeht. */
export function syntaktischeDisambig(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w || menge(w.kand.map((k) => k.pos)).length < 2) return 'nein';
  return nebensatztyp(an, si, ti).length > 0 && !nebensatztyp(an, si, ti).includes('unbestimmt') ? 'ja' : 'nein';
}

/** Morphosyntax (13.28): Wort trägt Flexionsmerkmale und steht in einem Satz mit finitem Verb. */
export function morphosyntax(an, si, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'nein';
  const flektiert = w.kand.some((k) =>
    ['case', 'number', 'gender', 'person', 'tense'].some((n) => k.f[n] !== undefined)
  );
  const finitesVerb = an.saetze[si].teile.some((_, ci) => verbgruppe(an, si, ci).finitum !== null);
  return flektiert && finitesVerb ? 'ja' : 'nein';
}

/** Dependenzkopf (13.16, 13.19): Kopfwort (Text) der Dependenzrelation; Wurzel für den Verbkopf des Hauptsatzes. */
export function dependenzkopf(an, si, ti) {
  const ci = teilIdx(an, si, ti);
  if (ci < 0) return null;
  const w = wortOf(an, ti);
  if (!w) return null;
  const gr = gruppen(an, si, ci).find((g) => g.tokens.includes(ti));
  if (gr && gr.typ === 'NP' && gr.kopf !== ti && gr.kopf !== null) return tx(an, gr.kopf);
  const vg = verbgruppe(an, si, ci);
  const haupt = hauptsatzTeile(an, si);
  const wurzel = haupt.length ? verbgruppe(an, si, haupt[0]).finitum : null;
  if (vg.finitum === ti && (haupt.length === 0 || ci === haupt[0])) return 'Wurzel';
  if (vg.finitum === ti || (gr && gr.typ === 'NP' && gr.kopf === ti)) {
    if (wurzel !== null && wurzel !== undefined && wurzel !== ti) return tx(an, wurzel);
    return 'Wurzel';
  }
  return 'Wurzel';
}

/** Lesartenmehrdeutigkeit eines Wortes (Analysebasis, 16.24): mindestens zwei Lesarten mit verschiedenen Merkmalen. */
export function lesartenMehrdeutig(an, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'nein';
  return w.kand.length >= 2 ? 'ja' : 'nein';
}

/** Silbenkerne eines Wortes (15.10, Sprechsilbe): Anzahl der Vokalkerne. */
export function sprechsilbenZahl(wort) {
  return silben(wort).kerne;
}

/** Versalien (15.15): Wort aus Großbuchstaben, mindestens zwei Zeichen. */
export function versalien(wort) {
  return /^[A-ZÄÖÜ]{2,}$/u.test(wort) ? 'ja' : 'nein';
}

/** Anführungszeichenart (15.12, Typografie): deutsche, gerade oder keine. */
export function anfuehrungsart(zeichen) {
  if (['„', '“', '‚', '‘'].includes(zeichen)) return 'deutsche-anfuehrung';
  if (zeichen === '"') return 'gerade-anfuehrung';
  return null;
}

/** Gliederungszeichen (14.02, RW2024 § 75 E1): Komma, Semikolon, Doppelpunkt, Klammer, Gedankenstrich. */
export function gliederungszeichen(zeichen) {
  return GLIEDERUNG.has(zeichen) ? 'ja' : 'nein';
}

/** Auslassungspunkte (14.27, RW2024 § 78): das Zeichen … oder drei Punkte in Folge (Leerzeichen-Tokens übersprungen). */
export function auslassung(an, ti) {
  const t = tx(an, ti);
  if (t === '…') return 'ja';
  if (t !== '.') return 'nein';
  const folge = an.tokens
    .map((tk, i) => ({ i, kind: tk.kind }))
    .filter((x) => x.i >= ti && x.kind !== 'space')
    .slice(0, 3)
    .map((x) => tx(an, x.i));
  return folge.length === 3 && folge.every((z) => z === '.') ? 'ja' : 'nein';
}

/** Satzindex eines Wortes (19.04): Nummer des Satzes, zu dem das Token gehört. */
export function satzindexWort(an, ti) {
  return String(satzIdx(an, ti));
}
// ---------------------------------------------------------------- Runde 1 (GL-6c, RUNDE1-AUFTRAG vom 2026-10-15)
// Kern unverändert. Regionale Merkmale lesen die Regionaltabelle des Produkts (orthos-de, regionalEquivalents) über den
// Ladepfad in tools/w7-gl-6c/pipeline.mjs; diese Funktion liest keine Dateien. Listen ohne Normbeleg sind gekennzeichnet.
// Normstatus (Runde 1, Konsultationen einzeln protokolliert): denn, trotzdem, ob, sooft, wenngleich, sondern sind in den
// gelesenen Abschnitten von Q-N01 (Komma-Kapitel) und Q-G02 (S. 69, 84–90) nicht eindeutig belegt; adversative und
// restriktive Subjunktionen (während als Adversativ, wohingegen, soweit, insofern, insoweit) sind in Q-G02 und in den
// abgerufenen Seiten von Q-G01 (grammis) nicht belegt. Diese Listen gelten als „Liste ohne Normbeleg, heuristisch“.

const REGIONEN = ['AT', 'DE', 'CH'];

/** Index der regionalen Tabelle (Eintrag mit forms je Region): Form -> Menge der Regionen, in denen sie gebräuchlich ist. */
export function regionalIndex(eintraege) {
  const liste = Array.isArray(eintraege) ? eintraege : [];
  const formen = new Map();
  for (const e of liste) {
    for (const r of REGIONEN) {
      for (const f of e.forms?.[r] ?? []) {
        if (!formen.has(f)) formen.set(f, new Set());
        formen.get(f).add(r);
      }
    }
  }
  return Object.freeze({ eintraege: liste, formen });
}

/** Regionen, in denen das Wort gebräuchlich ist (sortiert); null, wenn die Tabelle das Wort nicht führt (keine Markierung). */
export function regionenVon(index, wort) {
  const menge = index.formen.get(wort);
  return menge ? [...menge].sort() : null;
}

/** Austriazismus (18.09): in AT gebräuchlich, in DE nicht. Rückgabe: 'AT' oder null. */
export function austriazismus(index, wort) {
  const r = regionenVon(index, wort);
  return r && r.includes('AT') && !r.includes('DE') ? 'AT' : null;
}

/** Helvetismus (18.10): in CH gebräuchlich, in DE nicht. Rückgabe: 'CH' oder null. */
export function helvetismus(index, wort) {
  const r = regionenVon(index, wort);
  return r && r.includes('CH') && !r.includes('DE') ? 'CH' : null;
}

/** Teutonismus / Deutschlandismus (18.11): in DE gebräuchlich, in AT nicht. Eine Gleichheit mit CH wird nicht ausgeschlossen. */
export function teutonismus(index, wort) {
  const r = regionenVon(index, wort);
  return r && r.includes('DE') && !r.includes('AT') ? 'DE' : null;
}

/** Nationale Standardvarietät (18.05): nationale Ausprägung AT oder CH (Austriazismus oder Helvetismus). Liste. */
export function nationaleVarietaet(index, wort) {
  return [austriazismus(index, wort), helvetismus(index, wort)].filter(Boolean);
}

/** Regionalismus (18.12): gebräuchlich in einzelnen, nicht in allen drei Regionen. Liste der Regionen oder null. */
export function regionalismus(index, wort) {
  const r = regionenVon(index, wort);
  return r && r.length < REGIONEN.length ? r : null;
}

/** Verwendbarkeit in einer Region (18.06–18.08): gebräuchlich in der Region oder nicht von der Tabelle erfasst. */
export function verwendbarIn(index, wort, region) {
  const r = regionenVon(index, wort);
  return r === null || r.includes(region) ? 'ja' : 'nein';
}

/** Zweifelsfall (18.31): in einem Eintrag der Tabelle stehen einer Region zwei oder mehr zulässige Formen, darunter das Wort. */
export function zweifelsfall(index, wort) {
  const regionen = new Set();
  for (const e of index.eintraege) {
    for (const r of REGIONEN) {
      const liste = e.forms?.[r] ?? [];
      if (liste.length >= 2 && liste.includes(wort)) regionen.add(r);
    }
  }
  return [...regionen].sort();
}

/** Lemma/Wortart-Paare einer Wortform aus den Lexikon-Kandidaten (16.06, 16.08), sortiert. */
export function lemmaWortartPaare(an, ti) {
  const w = wortOf(an, ti);
  if (!w) return [];
  return [...new Set(w.kand.map((k) => `${k.lemma}/${k.pos}`))].sort();
}

/** Homonymie und Homografie nach Lexikon (16.06, 16.08): mindestens zwei Lemmata oder zwei Wortarten für die Wortform. Keine Bedeutungsaussage. */
export function homonymie(an, ti) {
  const w = wortOf(an, ti);
  if (!w) return 'nein';
  const lemmata = new Set(w.kand.map((k) => k.lemma));
  const arten = new Set(w.kand.map((k) => k.pos));
  return lemmata.size >= 2 || arten.size >= 2 ? 'ja' : 'nein';
}

/**
 * Feste Wendungen (16.27–16.29). Eigene Liste, Liste ohne Normbeleg, heuristisch: keine konsultierte Quelle (Q-G02, Q-N01,
 * Q-G01-Seiten) führt diese Wendungen. Erkannt werden nur die gelisteten Wortfolgen (ohne Flexion, ohne Groß-/Kleinschreibung).
 */
export const FESTE_WENDUNGEN = Object.freeze([
  Object.freeze({ wendung: 'Hals über Kopf', typ: 'idiom' }),
  Object.freeze({ wendung: 'in Hülle und Fülle', typ: 'idiom' }),
  Object.freeze({ wendung: 'kurz und gut', typ: 'idiom' }),
  Object.freeze({ wendung: 'ins Blaue hinein', typ: 'idiom' }),
  Object.freeze({ wendung: 'von der Hand in den Mund', typ: 'idiom' }),
  Object.freeze({ wendung: 'auf den Hund gekommen', typ: 'idiom' }),
  Object.freeze({ wendung: 'unter vier Augen', typ: 'phraseologismus' }),
  Object.freeze({ wendung: 'zur Verfügung stellen', typ: 'kollokation' }),
  Object.freeze({ wendung: 'in Erwägung ziehen', typ: 'kollokation' }),
  Object.freeze({ wendung: 'Rechnung tragen', typ: 'kollokation' }),
]);

/** Wortfolge des Satzes (nur Wörter, in Satzfolge): [{ ti, text }]. */
export function wortfolge(an) {
  return [...an.woerter.entries()].sort((a, b) => a[0] - b[0]).map(([ti, w]) => ({ ti, text: w.text }));
}

/** Feste Wendungen, die das Wort (Token ti) umfassen: Liste der Einträge aus FESTE_WENDUNGEN. */
export function festeWendungenVon(an, ti) {
  const folge = wortfolge(an);
  const pos = folge.findIndex((w) => w.ti === ti);
  if (pos < 0) return [];
  const texte = folge.map((w) => w.text.toLowerCase());
  const treffer = [];
  for (const e of FESTE_WENDUNGEN) {
    const teile = e.wendung.toLowerCase().split(' ');
    for (let s = 0; s + teile.length <= texte.length; s++) {
      if (pos >= s && pos < s + teile.length && teile.every((t, k) => texte[s + k] === t)) treffer.push(e);
    }
  }
  return treffer;
}
