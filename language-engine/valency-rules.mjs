// W6 VR (agent VR, valency grammar rules): five narrow German rules built on the valency lexicon's K/S evidence.
// Every rule is a closed list of verb forms plus a closed pattern with explicit exclusions, in the same convention as
// kb-rules.mjs: no morphology dictionary, no file access, offsets in UTF-16. runValencyRules is called from
// runAdditionalRules inside the German branch. Only lexicon fields with evidence K (knowledge) or S (single-page lookup)
// are used; W and H values are never used. candidate/tests/grammar-w6-vr-rules.test.mjs checks the evidence of every verb
// named here against candidate/lexicon/runtime/valency/valency-de.mjs.
import { directSpeechSpans } from './dialect-dialogue.mjs';
const VR_PROFILES = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
const vrDefinition = (id, category, description, explanation, extra = {}) => ({
  id,
  version: 1,
  language: 'de',
  category,
  severity: 'warning',
  profiles: VR_PROFILES,
  description,
  explanation,
  source: 'Draftbound valency heuristic (agent VR, valency lexicon K/S evidence)',
  documentationId: id,
  autoFixSafety: 'REVIEW_REQUIRED',
  ...extra,
});

export const VALENCY_RULE_DEFINITIONS = [
  vrDefinition(
    'DB-DE-GRAMMAR-0030',
    'GRAMMAR',
    'haben statt sein bei Verben mit Ortswechsel oder Zustandswechsel',
    'Verben wie „gehen“, „kommen“ oder „bleiben“ bilden das Perfekt mit „sein“: „Er ist gegangen.“, nicht „Er hat gegangen.“. Im Plusquamperfekt und im Konjunktiv gilt dasselbe: „waren gekommen“, „wäre geblieben“. Die Regel meldet nur das Hilfsverb vor einem Partizip aus einer festen Liste von Verben, die nur mit „sein“ gebildet werden. Verben mit zwei Hilfsverben und Verben, die mit Akkusativobjekt „haben“ verlangen, bleiben unberührt.',
    {
      source:
        'Draftbound valency heuristic (Hilfsverb aus dem Valenzlexikon, Evidenz K/S); kein Paragraf im Amtlichen Regelwerk 2024',
    }
  ),
  vrDefinition(
    'DB-DE-GRAMMAR-0031',
    'GRAMMAR',
    'Akkusativ oder Dativ statt Genitiv nach Genitivverb',
    'Einige Verben verlangen ein Genitivobjekt: „Wir gedenken der Toten“, „Er bedarf keiner Hilfe“, „Sie enthält sich der Stimme“. Steht stattdessen ein Artikel oder Pronomen im Akkusativ oder Dativ, ist der Satz nicht standardgemäß. Die Regel meldet nur feste Verbformen aus einer geprüften Liste mit unmittelbar folgendem Artikel. Bei „jemanden einer Sache anklagen“ wird nur die Sache im Akkusativ oder Dativ gemeldet. „entbehren“ und „annehmen“ bleiben unberührt, weil sie auch mit Akkusativ gebraucht werden.',
    { source: 'Duden-Grammatik (Genitivrektion); Valenzlexikon (G, Evidenz S); Draftbound valency heuristic' }
  ),
  vrDefinition(
    'DB-DE-GRAMMAR-0032',
    'GRAMMAR',
    'ihn nach weiterem Dativverb',
    'Die Verben „fehlen“ und „gleichen“ verlangen ein Dativobjekt: „Die Mutter fehlt ihm.“ „ihn“ ist Akkusativ und steht hier falsch. Die Regel meldet nur „ihn“ direkt nach einer finiten Form dieser Verben, die im Valenzlexikon ein obligatorisches Dativobjekt und kein Akkusativobjekt haben. Die Verben der Liste von DB-DE-GRAMMAR-0019 werden dort geprüft und hier nicht wiederholt.',
    {
      source:
        'Valenzlexikon (obligatorisches Dativobjekt ohne Akkusativ, Evidenz K/S); Draftbound valency heuristic (Kasusrektion)',
    }
  ),
  vrDefinition(
    'DB-DE-GRAMMAR-0033',
    'GRAMMAR',
    'Fehlendes Reflexivpronomen bei sich-Verben',
    'Einige Verben stehen immer mit dem Reflexivpronomen „sich“: „Er beeilte sich.“, „Sie verliebte sich in ihn.“, „Er sehnte sich nach Hause.“ Ohne „sich“ ist die Form unvollständig. Die Regel meldet nur diese Verben, wenn ein Personalpronomen als Subjekt unmittelbar vor der Verbform steht und kein Reflexivpronomen folgt. Bei „weigern“ („weigerte zu“), „bedanken“ („bedankte für“, „bedankte bei“) und „kümmern“ („kümmerte um“) wird nur die Vergangenheit geprüft, weil die Gegenwart schon DB-DE-GRAMMAR-0028 abdeckt.',
    {
      source:
        'Duden-Grammatik (reflexive Verben); Valenzlexikon (Reflexivität, Evidenz S); Draftbound valency heuristic',
    }
  ),
  vrDefinition(
    'DB-DE-GRAMMAR-0034',
    'GRAMMAR',
    'Dativ statt Akkusativ nach Präpositionalobjekt',
    'Manche Verben verlangen mit ihrer Präposition den Akkusativ: „achten auf den Verkehr“, „verzichten auf das Geld“, „sich erinnern an den Tag“. Steht dort „dem“ oder „einem“, ist der Fall falsch. Die Regel meldet nur diese Verbindungen mit einem Substantiv aus einer engen Liste mit festem Genus, so dass die richtige Form angegeben werden kann. Ortsangaben wie „auf dem Bahnsteig“ bleiben unberührt, weil ihre Nomen nicht auf der Liste stehen.',
    {
      source:
        'Duden-Grammatik (Rektion der Präpositionalobjekte); Valenzlexikon (pp:<Präposition>+A, Evidenz K/S, ohne pp:<Präposition>+D); Draftbound valency heuristic',
    }
  ),
];

// ---------------------------------------------------------------- word lists (closed)
const W = '[\\p{L}\\p{M}]';
const VR_ADVERBS =
  'nicht|nie|noch|schon|gerade|eben|auch|dann|doch|wohl|sicher|bereits|sofort|wieder|erst|gestern|heute|morgen|früh|spät|gleich|dort|hier|so|also|leider|ja|nun|sehr';

// 0030: participles of verbs whose lexicon aux field is s (K or S) and that have no haben-use in the same frame.
// Left out on purpose: fahren, laufen, fliegen, folgen (haben with dative object), begegnen, passieren, springen, angehen,
// durchgehen, eingehen, nachgehen, vorkommen, ankommen, einfallen, fallen (gefallen takes haben), scheitern, reisen,
// rennen, wandern, platzen, eintreten, steigen, sein, werden (only geworden is used, see the table).
const VR_AUX_S_PARTICIPLES = {
  gegangen: 'gehen',
  gekommen: 'kommen',
  geblieben: 'bleiben',
  gestorben: 'sterben',
  geworden: 'werden',
  gelungen: 'gelingen',
  aufgestanden: 'aufstehen',
  aufgewacht: 'aufwachen',
  eingeschlafen: 'einschlafen',
  verschwunden: 'verschwinden',
  geflohen: 'fliehen',
  erschienen: 'erscheinen',
  ausgestorben: 'aussterben',
  entkommen: 'entkommen',
  entstanden: 'entstehen',
  losgegangen: 'losgehen',
  zurückgekehrt: 'zurückkehren',
  ausgegangen: 'ausgehen',
  aufgestiegen: 'aufsteigen',
  gesunken: 'sinken',
};
const VR_AUX_H_FORMS =
  'hat|hatte|hatten|habe|hast|hattest|hattet|habt|haben|hätte|hättest|hätten|hättet|Hat|Hatte|Hatten|Habe|Haben|Hätte';
// Finite haben-form -> finite sein-form (same case as the original).
const VR_AUX_SEIN = {
  hat: 'ist',
  hatte: 'war',
  hatten: 'waren',
  habe: 'bin',
  hast: 'bist',
  hattest: 'warst',
  hattet: 'wart',
  habt: 'seid',
  haben: 'sind',
  hätte: 'wäre',
  hättest: 'wärst',
  hätten: 'wären',
  hättet: 'wärt',
  Hat: 'Ist',
  Hatte: 'War',
  Hatten: 'Waren',
  Habe: 'Bin',
  Haben: 'Sind',
  Hätte: 'Wäre',
};
// Articles that are never genitive and never nominative: den, dem, einen, einem, keinen, keinem, diesen, diesem. Forms such as
// die, das, eine, ein, keine and diese can also be the subject of a verb-second clause ("Am 3. November gedachten die
// Menschen ..."), so they are not reported. No replacement: the genitive of the noun is not known without morphology.
const VR_NOT_GEN_ARTICLE = 'den|dem|einen|einem|keinen|keinem|diesen|diesem';
// 0031, direct genitive verbs (lexicon: bedürfen G, walten G, gedenken !G, evidence S or K for the frame).
// entbehren is left out because the accusative is also listed for it, and annehmen (sich annehmen + G) is left out
// because "nimmt sich den Kuchen" is correct.
const VR_GEN_DIRECT =
  'bedarf|bedarfst|bedürfe|bedürfen|bedürft|bedurfte|bedurften|bedürfte|bedürften|bedürftest|gedenke|gedenkst|gedenkt|gedenken|gedachte|gedachten|gedachtest|waltet|walte|walten|waltete|walteten';
// 0031, reflexive genitive verbs (coordinator list): the object follows the reflexive pronoun: "erbarmt sich der Armen".
const VR_GEN_REFL =
  'enthalte|enthältst|enthält|enthalten|enthielt|enthielten|bediene|bedienst|bedient|bedienen|bediente|bedienten|erbarme|erbarmst|erbarmt|erbarmen|erbarmte|erbarmten|vergewissere|vergewisserst|vergewissert|vergewissern|vergewisserte|vergewisserten|entsinne|entsinnst|entsinnt|entsinnen|entsann|entsannen|entledige|entledigst|entledigt|entledigen|entledigte|entledigten|erfreue|erfreust|erfreut|erfreuen|erfreute|erfreuten|erwehre|erwehrst|erwehrt|erwehren|erwehrte|erwehrten|rühme|rühmst|rühmt|rühmen|rühmte|rühmten|besinne|besinnst|besinnt|besinnen|besann|besannen';
// 0031, jemanden einer Sache: the person is accusative (ihn, sie, ...), the matter is dative or accusative where the genitive belongs.
const VR_GEN_PERSON =
  'anklagte|anklagten|beschuldige|beschuldigst|beschuldigt|beschuldigen|beschuldigte|beschuldigten|verdächtige|verdächtigst|verdächtigt|verdächtigen|verdächtigte|verdächtigten|beraube|beraubst|beraubt|berauben|beraubte|beraubten|überführe|überführst|überführt|überführen|überführte|überführten';
// 0032: dative verbs without accusative frame (lexicon !D, no A, K/S) that DB-DE-GRAMMAR-0019 does not list.
const VR_DAT_VERBS =
  'fehle|fehlst|fehlt|fehlen|fehlte|fehltest|fehlten|fehltet|gleiche|gleichst|gleicht|gleichen|glich|glichst|glichen';
// 0033: obligatory reflexive verbs (lexicon refl 2, evidence S). schämt (3rd person present) is left to DB-DE-GRAMMAR-0028.
const VR_REFL_OBLIGATORY =
  'beeile|beeilst|beeilt|beeilen|beeilte|beeiltest|beeilten|schäme|schämst|schämen|schämte|schämten|schämtest|verliebe|verliebst|verlieben|verliebte|verliebten|erhole|erholst|erholt|erholen|erholte|erholten|erholtest|entschließe|entschließt|entschließen|entschloss|verirre|verirrst|verirrt|verirren|verirrte|verirrten|verirrtest|sehne|sehnst|sehnt|sehnen|sehnte|sehnten|sehntest';
const VR_SUBJECT = 'ich|du|er|sie|wir|ihr|Ich|Du|Er|Sie|Wir|Ihr';
const VR_REFL_PRONOUNS = 'sich|mich|dich|uns|euch|Sich|Mich|Dich|Uns|Euch';
// 0033, main-sense verbs in their reflexive pattern, past forms only (present forms are DB-DE-GRAMMAR-0028).
const VR_REFL_FLAGGED = [
  { forms: 'weigerte|weigerten|weigertest', after: 'zu' },
  { forms: 'bedankte|bedankten|bedanktest', after: 'bei|für' },
  { forms: 'kümmerte|kümmerten|kümmertest', after: 'um' },
];
// 0034: verb -> preposition with an accusative object (lexicon pp:<prep>+A, evidence K/S, no pp:<prep>+D). Verbs of
// DB-DE-GRAMMAR-0027 (warten, hoffen, denken, freuen über, kämpfen, bedanken) are not repeated here.
const VR_PREP_VERBS = [
  { forms: 'achte|achtest|achtet|achten|achtete|achteten', prep: 'auf' },
  { forms: 'verzichte|verzichtest|verzichtet|verzichten|verzichtete|verzichteten', prep: 'auf' },
  { forms: 'verlasse|verlässt|verlassen|verließ|verließen', prep: 'auf', reflexive: true },
  { forms: 'zähle|zählst|zählt|zählen|zählte|zählten', prep: 'auf' },
  { forms: 'freue|freust|freut|freuen|freute|freuten', prep: 'auf', reflexive: true },
  { forms: 'erinnere|erinnerst|erinnert|erinnern|erinnerte|erinnerten', prep: 'an', reflexive: true },
  { forms: 'glaube|glaubst|glaubt|glauben|glaubte|glaubten', prep: 'an' },
  { forms: 'antworte|antwortest|antwortet|antworten|antwortete|antworteten', prep: 'auf' },
  { forms: 'reagiere|reagierst|reagiert|reagieren|reagierte|reagierten', prep: 'auf' },
  { forms: 'gewöhne|gewöhnst|gewöhnt|gewöhnen|gewöhnte|gewöhnten', prep: 'an', reflexive: true },
];
// Nouns with a fixed gender (m: dem -> den, einem -> einen; n: dem -> das, einem -> ein). No nouns that can mark a place.
const VR_NOUN_GENDER = {
  Erfolg: 'm',
  Sieg: 'm',
  Termin: 'm',
  Anruf: 'm',
  Brief: 'm',
  Bescheid: 'm',
  Besuch: 'm',
  Vorschlag: 'm',
  Fehler: 'm',
  Unterschied: 'm',
  Preis: 'm',
  Hinweis: 'm',
  Ruf: 'm',
  Moment: 'm',
  Geburtstag: 'm',
  Anfang: 'm',
  Gewinn: 'm',
  Abschluss: 'm',
  Entschluss: 'm',
  Tag: 'm',
  Abend: 'm',
  Zug: 'm',
  Bus: 'm',
  Flug: 'm',
  Ende: 'n',
  Ergebnis: 'n',
  Geld: 'n',
  Angebot: 'n',
  Geschenk: 'n',
  Ziel: 'n',
  Problem: 'n',
  Thema: 'n',
  Ereignis: 'n',
  Gespräch: 'n',
  Konzert: 'n',
  Essen: 'n',
  Wochenende: 'n',
};
const VR_NOUN_ALT = Object.keys(VR_NOUN_GENDER).join('|');

// ---------------------------------------------------------------- regular expressions (built once)
const VR_RX = {
  // group 1 aux, 2 space, 3 adverbs, 4 participle
  auxSein: new RegExp(
    `(?<!${W})(${VR_AUX_H_FORMS})([ \\t]+)((?:(?:${VR_ADVERBS})[ \\t]+)*)(${Object.keys(VR_AUX_S_PARTICIPLES).join('|')})(?!${W})`,
    'gu'
  ),
  // group 1 verb, 2 space, 3 adverbs, 4 article
  genDirect: new RegExp(
    `(?<!${W})(${VR_GEN_DIRECT})([ \\t]+)((?:(?:${VR_ADVERBS})[ \\t]+)*)(${VR_NOT_GEN_ARTICLE})(?=[ \\t]+\\p{L})(?!${W})`,
    'gu'
  ),
  // group 1 verb, 2 space, 3 sich, 4 space, 5 article
  genRefl: new RegExp(
    `(?<!${W})(${VR_GEN_REFL})([ \\t]+)(sich)([ \\t]+)(${VR_NOT_GEN_ARTICLE})(?=[ \\t]+\\p{L})(?!${W})`,
    'gu'
  ),
  // group 1 verb, 2 space, 3 pronoun, 4 space, 5 article
  genPerson: new RegExp(
    `(?<!${W})(${VR_GEN_PERSON})([ \\t]+)(ihn|sie|es|mich|dich|uns|euch)([ \\t]+)(den|dem|einen|einem)(?=[ \\t]+\\p{Lu})(?!${W})`,
    'gu'
  ),
  // group 1 verb, 2 space, 3 ihn
  datIhn: new RegExp(
    `(?<!${W})(${VR_DAT_VERBS})([ \\t]+)(ihn)(?!${W})(?![ \\t]+(?:aus|ab|an|auf|ein|um|vor|nach|weg|mit|zu|fest|los)(?!${W}))`,
    'gu'
  ),
  // group 1 subject, 2 space, 3 verb
  reflObligatory: new RegExp(
    `(?<!${W})(${VR_SUBJECT})([ \\t]+)(${VR_REFL_OBLIGATORY})(?!${W})(?![ \\t]+(?:${VR_REFL_PRONOUNS})(?!${W}))`,
    'gu'
  ),
  // group 1 subject, 2 space, 3 verb, 4 following word
  reflFlagged: VR_REFL_FLAGGED.map((spec) => ({
    ...spec,
    rx: new RegExp(`(?<!${W})(${VR_SUBJECT})([ \\t]+)(${spec.forms})[ \\t]+(${spec.after})(?!${W})`, 'gu'),
  })),
  // named groups: verb, article, noun; reflexive pronoun optional between verb and preposition
  prepCase: VR_PREP_VERBS.map((spec) => ({
    ...spec,
    rx: new RegExp(
      `(?<!${W})(?<verb>${spec.forms})(?:[ \\t]+(?:mich|dich|sich|uns|euch))?[ \\t]+${spec.prep}[ \\t]+(?<art>dem|einem)[ \\t]+(?<noun>${VR_NOUN_ALT})(?!${W})`,
      'gud'
    ),
  })),
};

// ---------------------------------------------------------------- helpers
// A subject pronoun that follows a preposition or an object pronoun is an object ("in sie verliebt", "zu ihr verirrt").
const VR_OBJECT_BEFORE =
  /(?<![\p{L}\p{M}])(?:in|auf|an|für|mit|bei|von|zu|nach|über|um|gegen|ohne|aus|vor|durch|seit|bis|unter|zwischen|hinter|neben|wegen|trotz|sich|mich|dich|uns|euch|ihn|ihm|den|dem|einen|einem)[ \t]+$/iu;
const vrSubjectOk = (text, index) => !VR_OBJECT_BEFORE.test(text.slice(Math.max(0, index - 24), index));
const vrClauseEnd = (text, index) => {
  const m = /[.!?;:\n]/u.exec(text.slice(index));
  return m ? index + m.index : text.length;
};
// "zu" plus an infinitive later in the same clause: "gedenke das zu tun" means "intend", which is correct.
const vrZuAhead = (text, index) => /(?<![\p{L}\p{M}])zu[ \t]+\p{Ll}/u.test(text.slice(index, vrClauseEnd(text, index)));
// A participle followed by a modal: "hätten entkommen können" takes haben because of the modal.
const VR_MODAL_AFTER =
  /^[ \t]+(?:können|müssen|wollen|sollen|dürfen|mögen|lassen|werden|brauchen|sehen|hören|fühlen|scheinen)(?![\p{L}\p{M}])/u;

// ---------------------------------------------------------------- rules
export function runValencyRules(
  text,
  { add, enabled = () => true, language, kernAktiv = null, speechSpans = null } = {}
) {
  if (!add || !String(language ?? '').startsWith('de')) return;
  const t = String(text);

  if (enabled('DB-DE-GRAMMAR-0030')) {
    for (const m of t.matchAll(VR_RX.auxSein)) {
      const [, aux, , , participle] = m;
      const replacement = VR_AUX_SEIN[aux];
      if (!replacement) continue;
      if (VR_MODAL_AFTER.test(t.slice(m.index + m[0].length))) continue; // Modalverb-Perfekt: the modal takes haben
      add(
        'DB-DE-GRAMMAR-0030',
        m.index,
        m.index + aux.length,
        `Das Partizip „${participle}“ wird mit „sein“ gebildet: „${replacement} ${participle}“.`,
        [replacement],
        0.85
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0031')) {
    for (const m of t.matchAll(VR_RX.genDirect)) {
      const verb = m[1],
        article = m[4];
      const start = m.index + verb.length + m[2].length + m[3].length;
      if (/^gedenk|^gedach/u.test(verb) && vrZuAhead(t, start)) continue; // "gedenke das zu tun": intend
      if (!vrSubjectOk(t, m.index)) continue;
      add(
        'DB-DE-GRAMMAR-0031',
        start,
        start + article.length,
        `Das Verb „${verb}“ verlangt ein Genitivobjekt; „${article}“ ist hier nicht richtig.`,
        [],
        0.8
      );
    }
    for (const m of t.matchAll(VR_RX.genRefl)) {
      const verb = m[1],
        article = m[5];
      const start = m.index + verb.length + m[2].length + m[3].length + m[4].length;
      add(
        'DB-DE-GRAMMAR-0031',
        start,
        start + article.length,
        `Das Verb „${verb}“ mit „sich“ verlangt ein Genitivobjekt; „${article}“ ist hier nicht richtig.`,
        [],
        0.8
      );
    }
    for (const m of t.matchAll(VR_RX.genPerson)) {
      const verb = m[1],
        article = m[5];
      const start = m.index + verb.length + m[2].length + m[3].length + m[4].length;
      add(
        'DB-DE-GRAMMAR-0031',
        start,
        start + article.length,
        `Bei „${verb}“ steht die Sache im Genitiv, nicht mit „${article}“.`,
        [],
        0.75
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0032')) {
    for (const m of t.matchAll(VR_RX.datIhn)) {
      const end = m.index + m[0].length;
      add(
        'DB-DE-GRAMMAR-0032',
        end - 3,
        end,
        `Nach „${m[1]}“ steht ein Dativobjekt; das Pronomen lautet „ihm“, nicht „ihn“.`,
        ['ihm'],
        0.85
      );
    }
  }
  if (enabled('DB-DE-GRAMMAR-0033')) {
    // RK24-P18: Verben der Liste Q-S02 meldet OG-DE-KASUS-0054, solange der Kern aktiv ist: ohne Präposition (beeilen, verirren) immer, mit Präposition (schämen, verlieben, entschließen, sehnen), wenn sie im Teilsatz folgt.
    const kern = typeof kernAktiv === 'function' && kernAktiv('OG-DE-KASUS-0054');
    const kernDeckt = (verb, ende) => {
      if (!kern) return false;
      const v = verb.toLowerCase();
      if (/^(beeil|verirr)/u.test(v)) return true;
      const pp = /^schäm/u.test(v)
        ? ['für', 'vor']
        : /^verlieb/u.test(v)
          ? ['in']
          : /^entschl(ie|o)ss/u.test(v)
            ? ['zu']
            : /^sehn/u.test(v)
              ? ['nach']
              : null;
      if (!pp) return false;
      const rest = t
        .slice(ende)
        .split(/[,;.!?:\n]/u)[0]
        .toLowerCase()
        .split(/[^\p{L}]+/u);
      return rest.some((w) => pp.includes(w));
    };
    for (const m of t.matchAll(VR_RX.reflObligatory)) {
      const verb = m[3];
      const start = m.index + m[1].length + m[2].length;
      if (!vrSubjectOk(t, m.index) || kernDeckt(verb, start + verb.length)) continue;
      add(
        'DB-DE-GRAMMAR-0033',
        start,
        start + verb.length,
        `Das Verb „${verb}“ braucht das Reflexivpronomen „sich“: „${verb} sich“.`,
        [`${verb} sich`],
        0.8
      );
    }
    for (const spec of VR_RX.reflFlagged) {
      for (const m of t.matchAll(spec.rx)) {
        const verb = m[3];
        const start = m.index + m[1].length + m[2].length;
        if (!vrSubjectOk(t, m.index) || kern) continue; // weigerte zu, bedankte bei/für, kümmerte um: im Kern durch Q-S02 abgedeckt
        add(
          'DB-DE-GRAMMAR-0033',
          start,
          start + verb.length,
          `Das Verb „${verb}“ braucht im Satz das Reflexivpronomen „sich“: „${verb} sich“.`,
          [`${verb} sich`],
          0.8
        );
      }
    }
  }
  if (enabled('DB-DE-GRAMMAR-0034')) {
    // RK24-P16 (Opus, G35/G40): Kasus nach Präpositionalobjekt ist in direkter Rede typisch umgangssprachlich; keine Meldung in Rede.
    // F8: the speech spans of the context decision (they carry the start state of the text); without them the one run is asked.
    const rede = speechSpans ?? directSpeechSpans(t);
    const inRede = (pos) => rede.some((s) => pos >= s.start && pos < s.end);
    for (const spec of VR_RX.prepCase) {
      for (const m of t.matchAll(spec.rx)) {
        const { art, noun } = m.groups;
        const gender = VR_NOUN_GENDER[noun];
        const replacement = gender === 'm' ? (art === 'dem' ? 'den' : 'einen') : art === 'dem' ? 'das' : 'ein';
        const [start, end] = m.indices.groups.art;
        if (inRede(start)) continue;
        add(
          'DB-DE-GRAMMAR-0034',
          start,
          end,
          `Nach „${spec.prep}“ steht bei dieser Verbindung der Akkusativ: „${spec.prep} ${replacement} ${noun}“.`,
          [replacement],
          0.8
        );
      }
    }
  }
}
