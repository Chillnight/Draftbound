// W7-GrammatikEngine: Erklaerungen aus Merkmalen (Owner Paket D), vorbehaltlich C0.
// explain(finding, { uiLanguage }) erzeugt { templateId, de, en, message, shortMessage } ausschliesslich aus den
// Merkmalen (evidence) des Rohbefunds und aus festen, eigenformulierten Vorlagen je Regel (G-47). Freie Texte gibt es
// nicht; fehlen Merkmale, greift eine feste Ersatzvorlage, die nur den Normbezug nennt. Grenzen: message 500, shortMessage 160.
// Keine KI-Laufzeit, keine Genderformen. Englische Texte sind eigenformuliert und werden hier nicht sprachlich geprueft.
import { displayNormReference } from './norm-display.mjs';
import { getAllRuleMetadata, getRuleMetadata } from './rules-metadata.mjs';

export const EXPLAIN_LIMITS = Object.freeze({ message: 500, shortMessage: 160, slot: 80 });

/** Merkmalschluessel, die Vorlagen verwenden duerfen (alle anderen werden ignoriert). */
// GL-R: Merkmale der Befunde KASUS-0009, KONGRUENZ-0006, KONGRUENZ-0007 und KASUS-0010 (praeposition, kasus, zahl).
const MERKMALE = Object.freeze([
  'anchor',
  'conjunction',
  'verb',
  'verb2',
  // QG2: Merkmale, die Vorlagen lesen und die der Kern liefert; ohne sie fiel jede dieser Regeln auf die Ersatzvorlage zurück.
  'word',
  'antecedent',
  'first',
  'second',
  'determiner',
  'subject',
  'pronoun',
  'negation',
  'structure',
  'number',
  'person',
  'expected',
  'roleResolution',
  'bedeutung',
  'praeposition',
  'kasus',
  'zahl',
  'noun',
  'adjective',
  'article',
  'object',
  'particle',
  'phrase',
  'preposition',
]);

const NUMERUS = Object.freeze({ SIN: { de: 'Einzahl', en: 'singular' }, PLU: { de: 'Mehrzahl', en: 'plural' } });

/** B-A1: Vorlage einer Verwechslungsregel; `waehle(m)` liefert {de, en} oder null (dann Ersatzvorlage). */
function verwechsVorlage(familieId, kurzDe, kurzEn, waehle) {
  return {
    kurz: { de: kurzDe, en: kurzEn },
    waehle: (m) => {
      const t = waehle(m);
      return t ? { id: `OG-TPL-${familieId}-A`, de: t.de, en: t.en } : null;
    },
  };
}

/** Short text of the hint that a quotation is closed with another glyph (OG-DE-ZEICHEN-0017): it is paired, unlike the rule's other branches. */
const WRONG_CLOSING_GLYPH = Object.freeze({
  de: 'Anderes schließendes Anführungszeichen.',
  en: 'Different closing quotation mark.',
});

/** Feste Vorlagen je Regel. `waehle(m)` liefert die Vorlage aus den Merkmalen m oder null (dann Ersatzvorlage). */
const VORLAGEN = Object.freeze({
  // >>> Familienbloecke Stufe 2 am Ende dieser Tabelle (je Aufgabe ein markierter Block)
  'DB-DE-COMMA-0001': {
    kurz: { de: 'Komma vor „denn“ fehlt.', en: 'Comma before “denn” is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0001-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: „${m.conjunction}“ verbindet hier zwei Hauptsätze.`,
            en: `A comma is missing after “${m.anchor}”: “${m.conjunction}” joins two main clauses.`,
          }
        : null,
  },
  'DB-DE-COMMA-0002': {
    kurz: { de: 'Komma vor „aber“ oder „jedoch“ fehlt.', en: 'Comma before “aber” or “jedoch” is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? m.structure === 'contrast'
          ? {
              id: 'OG-TPL-KOMMA-0002-B',
              de: `Hinter „${m.anchor}“ fehlt ein Komma vor „${m.conjunction}“, das gegensätzliche Eigenschaften verbindet.`,
              en: `A comma is missing after “${m.anchor}” before “${m.conjunction}”, which joins contrasting properties.`,
            }
          : {
              id: 'OG-TPL-KOMMA-0002-A',
              de: `Hinter „${m.anchor}“ fehlt ein Komma vor „${m.conjunction}“, das zwei Sätze verbindet.`,
              en: `A comma is missing after “${m.anchor}” before “${m.conjunction}”, which joins two clauses.`,
            }
        : null,
  },
  'DB-DE-COMMA-0003': {
    kurz: { de: 'Komma vor „sondern“ fehlt.', en: 'Comma before “sondern” is missing.' },
    waehle: (m) =>
      m.anchor && m.negation
        ? {
            id: 'OG-TPL-KOMMA-0003-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Nach der Verneinung „${m.negation}“ leitet „sondern“ den Gegensatz ein.`,
            en: `A comma is missing after “${m.anchor}”: after the negation “${m.negation}”, “sondern” introduces the contrast.`,
          }
        : null,
  },
  'DB-DE-COMMA-0004': {
    kurz: { de: 'Komma vor dem Nebensatz fehlt.', en: 'Comma before the subordinate clause is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0004-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma vor dem Nebensatz mit „${m.conjunction}“.`,
            en: `A comma is missing after “${m.anchor}” before the subordinate clause introduced by “${m.conjunction}”.`,
          }
        : null,
  },
  'DB-DE-COMMA-0005': {
    kurz: { de: 'Komma nach dem Nebensatz fehlt.', en: 'Comma after the fronted clause is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0005-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Der vorangestellte Nebensatz mit „${m.conjunction}“ endet dort, bevor „${m.verb ?? ''}“ den Hauptsatz einleitet.`,
            en: `A comma is missing after “${m.anchor}”: the fronted clause introduced by “${m.conjunction}” ends there, before “${m.verb ?? ''}” starts the main clause.`,
          }
        : null,
  },
  'DB-DE-COMMA-0006': {
    kurz: { de: 'Komma vor der Infinitivgruppe fehlt.', en: 'Comma before the infinitive group is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0006-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma vor der Infinitivgruppe mit „${m.conjunction}“.`,
            en: `A comma is missing after “${m.anchor}” before the infinitive group introduced by “${m.conjunction}”.`,
          }
        : null,
  },
  'DB-DE-AGREE-0001': {
    kurz: { de: 'Verb passt nicht zum Subjekt.', en: 'Verb does not match the subject.' },
    waehle: (m) => {
      if (!m.verb || !m.expected) return null;
      // GL-5 (Glossar 07.41): Kollektivum mit Hinweis statt Fehler; die Bedeutung entscheidet über den Numerus.
      if (m.structure === 'kollektiv' && m.subject) {
        return {
          id: 'OG-TPL-KONGRUENZ-0001-K',
          de: `Bei dem Sammelbegriff „${m.subject}“ steht das Verb „${m.verb}“ im Plural; die Sinnkongruenz erlaubt auch den Singular „${m.expected}“. Die Bedeutung entscheidet.`,
          en: `With the collective “${m.subject}” the verb “${m.verb}” is plural; agreement in sense also allows the singular “${m.expected}”. The meaning decides.`,
          kurz: {
            de: 'Sammelbegriff: Singular oder Plural, die Bedeutung entscheidet.',
            en: 'Collective noun: singular or plural, the meaning decides.',
          },
        };
      }
      if (m.conjunction === 'und') {
        return {
          id: 'OG-TPL-KONGRUENZ-0001-B',
          de: `Die durch „und“ verbundenen Subjekte verlangen meist die Mehrzahl „${m.expected}“ statt „${m.verb}“.`,
          en: `Subjects joined by “und” usually require the plural “${m.expected}” instead of “${m.verb}”.`,
        };
      }
      if (!m.subject || !NUMERUS[m.number]) return null;
      return {
        id: 'OG-TPL-KONGRUENZ-0001-A',
        de: `Zum Subjekt „${m.subject}“ passt die ${NUMERUS[m.number].de} „${m.expected}“, nicht „${m.verb}“.`,
        en: `The ${NUMERUS[m.number].en} form “${m.expected}” fits the subject “${m.subject}”, not “${m.verb}”.`,
      };
    },
  },
  'DB-DE-AGREE-0002': {
    kurz: { de: 'Verb passt nicht zum Pronomen.', en: 'Verb does not match the pronoun.' },
    waehle: (m) =>
      m.pronoun && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0002-A',
            de: `Zum Pronomen „${m.pronoun}“ passt die Verbform „${m.expected}“, nicht „${m.verb}“.`,
            en: `The verb form “${m.expected}” fits the pronoun “${m.pronoun}”, not “${m.verb}”.`,
          }
        : null,
  },
  'DB-DE-AGREE-0003': {
    kurz: { de: 'Verbformen passen nicht zum gemeinsamen Subjekt.', en: 'Verb forms do not match the shared subject.' },
    waehle: (m) =>
      m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0003-A',
            de: `„${m.verb2}“ passt nicht zum gemeinsamen Subjekt von „${m.verb}“ nach „${m.conjunction ?? 'und'}“; möglich ist „${m.expected}“. Das Tempus wählt der Autor.`,
            en: `“${m.verb2}” does not match the shared subject of “${m.verb}” after “${m.conjunction ?? 'und'}”; “${m.expected}” is possible. The author chooses the tense.`,
          }
        : null,
  },
  // >>> KONGRUENZ (M2-D3)
  'OG-DE-KONGRUENZ-0001': {
    kurz: { de: 'Artikel und Nomen passen nicht zusammen.', en: 'Article and noun do not agree.' },
    waehle: (m) =>
      m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-K0001-A',
            de: `In „${m.subject}“ passen Begleiter und Nomen in Kasus, Zahl und Geschlecht nicht zusammen; möglich ist „${m.expected}“.`,
            en: `In “${m.subject}” the determiner and the noun do not agree in case, number and gender; “${m.expected}” is possible.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0002': {
    kurz: { de: 'Adjektivendung passt nicht zum Begleiter.', en: 'Adjective ending does not match the determiner.' },
    waehle: (m) => {
      if (!m.anchor || !m.subject || !m.expected) return null;
      // F12: the determiner can be the wrong word; the finding covers the group, its values are whole groups.
      if (m.structure === 'begleiter')
        return {
          id: 'OG-TPL-KONGRUENZ-K0002-B',
          de: `In „${m.subject}“ passt der Begleiter oder das Adjektiv nicht zu den anderen Wörtern; möglich ist „${m.expected}“.`,
          en: `In “${m.subject}” the determiner or the adjective does not fit the other words; “${m.expected}” is possible.`,
          kurz: { de: 'Begleiter und Adjektiv passen nicht zusammen.', en: 'Determiner and adjective do not agree.' },
        };
      return {
        id: 'OG-TPL-KONGRUENZ-K0002-A',
        de: `In „${m.subject}“ verlangt das Adjektiv die Endung „${m.expected}“, nicht „${m.anchor}“.`,
        en: `In “${m.subject}” the adjective needs the ending “${m.expected}”, not “${m.anchor}”.`,
      };
    },
  },
  'OG-DE-KONGRUENZ-0003': {
    kurz: { de: 'Verbform passt nicht zum Subjekt.', en: 'Verb form does not match the subject.' },
    waehle: (m) =>
      m.verb && m.expected && (m.subject || m.pronoun)
        ? {
            id: 'OG-TPL-KONGRUENZ-K0003-A',
            de: `Zum Subjekt „${m.subject ?? m.pronoun}“ passt die Verbform „${m.expected}“, nicht „${m.verb}“.`,
            en: `The verb form “${m.expected}” fits the subject “${m.subject ?? m.pronoun}”, not “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0004': {
    kurz: {
      de: 'Adjektivendung nach der Präposition passt nicht.',
      en: 'Adjective ending after the preposition does not fit.',
    },
    waehle: (m) =>
      m.anchor && m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-K0004-A',
            de: `In „${m.subject}“ verlangt das Adjektiv ohne Begleiter die starke Endung „${m.expected}“, nicht „${m.anchor}“.`,
            en: `In “${m.subject}” the adjective without a determiner needs the strong ending “${m.expected}”, not “${m.anchor}”.`,
          }
        : null,
  },
  // <<< KONGRUENZ
  // >>> KOMMA (M2-D4)
  'OG-DE-KOMMA-0001': {
    kurz: { de: 'Komma vor dem Relativsatz fehlt.', en: 'Comma before the relative clause is missing.' },
    waehle: (m) =>
      m.anchor && m.pronoun && m.verb
        ? m.structure === 'relative-v2'
          ? {
              id: 'OG-TPL-KOMMA-REL-0001-B',
              de: `Hinter „${m.anchor}“ fehlt ein Komma vor dem Relativsatz mit „${m.pronoun}“. Auch wenn das Verb direkt folgt („${m.verb}“), wird der Relativsatz durch Kommas abgetrennt, z. B. „Das Haus, das dort steht, ist alt.“`,
              en: `A comma is missing after “${m.anchor}” before the relative clause with “${m.pronoun}”. Even when the verb follows directly (“${m.verb}”), the relative clause is set off by commas, for example “The house, which stands there, is old.”`,
              kurz: { de: 'Komma vor dem Relativsatz fehlt.', en: 'Comma before the relative clause is missing.' },
            }
          : {
              id: 'OG-TPL-KOMMA-REL-0001-A',
              de: `Hinter „${m.anchor}“ fehlt ein Komma vor dem Relativsatz mit „${m.pronoun}“, der mit „${m.verb}“ endet.`,
              en: `A comma is missing after “${m.anchor}” before the relative clause with “${m.pronoun}”, which ends with “${m.verb}”.`,
            }
        : null,
  },
  'OG-DE-KOMMA-0002': {
    kurz: { de: 'Komma nach dem Relativsatz fehlt.', en: 'Comma after the relative clause is missing.' },
    waehle: (m) =>
      m.anchor && m.pronoun && m.verb
        ? {
            id: 'OG-TPL-KOMMA-REL-0002-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Der Relativsatz mit „${m.pronoun}“ endet dort, „${m.verb}“ setzt den Hauptsatz fort.`,
            en: `A comma is missing after “${m.anchor}”: the relative clause with “${m.pronoun}” ends there, and “${m.verb}” continues the main clause.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0003': {
    kurz: { de: 'Komma vor der Infinitivgruppe fehlt.', en: 'Comma before the infinitive group is missing.' },
    // Zweites Argument: Befundart (findingKind). Hinweis und Option dürfen weder ein fehlendes Komma behaupten noch eine Einschub-Lesart.
    waehle: (m, art) => {
      if (!m.anchor || !m.conjunction) return null;
      const kurz =
        m.structure === 'infinitive-closing'
          ? { de: 'Komma nach der Infinitivgruppe möglich.', en: 'Comma after the infinitive group is possible.' }
          : { de: 'Komma vor der Infinitivgruppe möglich.', en: 'Comma before the infinitive group is possible.' };
      if (art === 'option')
        return {
          id: 'OG-TPL-KOMMA-INF-0003-D',
          de: `Hinter „${m.anchor}“ kann ein Komma stehen, es ist hier aber nicht verlangt. Es zeigt nur, dass die Infinitivgruppe mit „${m.conjunction}“ eine eigene Gruppe bildet.`,
          en: `A comma may be placed after “${m.anchor}”, but it is not required here. It only shows that the infinitive group with “${m.conjunction}” forms a group of its own.`,
          kurz,
        };
      if (art === 'hint')
        return {
          id: 'OG-TPL-KOMMA-INF-0003-C',
          de: `Hinter „${m.anchor}“ gehört möglicherweise ein Komma: Ist die Infinitivgruppe mit „${m.conjunction}“ erweitert und gehört sie zum Verb, wird sie durch Komma abgetrennt. Das hängt von der Lesart ab.`,
          en: `A comma may belong after “${m.anchor}”: if the infinitive group with “${m.conjunction}” is extended and depends on the verb, it is set off by a comma. This depends on the reading.`,
          kurz,
        };
      if (m.structure === 'infinitive-closing' && m.verb)
        return {
          id: 'OG-TPL-KOMMA-INF-0003-B',
          de: `Hinter „${m.anchor}“ fehlt ein Komma. Die eingeschobene Infinitivgruppe endet dort, und „${m.verb}“ setzt den Hauptsatz fort. Eine eingeschobene Infinitivgruppe steht links und rechts im Komma, z. B. „Die Absicht, bald zu gehen, stand fest.“`,
          en: `A comma is missing after “${m.anchor}”. The inserted infinitive group ends there, and “${m.verb}” continues the main clause. An inserted infinitive group is set off by commas on both sides, for example “The plan, to leave soon, was fixed.”`,
          kurz: { de: 'Komma nach der Infinitivgruppe fehlt.', en: 'Comma after the infinitive group is missing.' },
        };
      return {
        id: 'OG-TPL-KOMMA-INF-0003-A',
        de: `Hinter „${m.anchor}“ fehlt ein Komma. Die erweiterte Infinitivgruppe mit „${m.conjunction}“ wird durch Komma abgetrennt, z. B. „Sie plante, den Pass bald zu sichern.“`,
        en: `A comma is missing after “${m.anchor}”. The extended infinitive group with “${m.conjunction}” is set off by a comma, for example “She planned, to secure the pass soon.”`,
        kurz: {
          de: 'Komma vor der Infinitivgruppe fehlt.',
          en: 'Comma before the infinitive group is missing.',
        },
      };
    },
  },
  'OG-DE-KOMMA-0004': {
    kurz: { de: 'Komma vor dem Nebensatz fehlt.', en: 'Comma before the subordinate clause is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-KON-0004-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma vor dem Nebensatz mit „${m.conjunction}“.`,
            en: `A comma is missing after “${m.anchor}” before the subordinate clause with “${m.conjunction}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0005': {
    kurz: { de: 'Komma nach dem Nebensatz fehlt.', en: 'Comma after the subordinate clause is missing.' },
    waehle: (m) =>
      m.anchor && m.verb
        ? {
            id: 'OG-TPL-KOMMA-KON-0005-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Der Nebensatz endet dort, „${m.verb}“ setzt den Hauptsatz fort.`,
            en: `A comma is missing after “${m.anchor}”: the subordinate clause ends there, and “${m.verb}” continues the main clause.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0006': {
    kurz: { de: 'Komma bei der direkten Rede fehlt.', en: 'Comma in direct speech is missing.' },
    waehle: (m) =>
      m.anchor && m.verb
        ? m.structure === 'carrier-inserted'
          ? {
              id: 'OG-TPL-KOMMA-REDE-0006-B',
              de: `Hinter „${m.anchor}“ fehlt ein Komma vor der folgenden wörtlichen Rede; „${m.verb}“ ist der eingeschobene Trägersatz.`,
              en: `A comma is missing after “${m.anchor}” before the following quotation; “${m.verb}” is the inserted carrier clause.`,
            }
          : {
              id: 'OG-TPL-KOMMA-REDE-0006-A',
              de: `Nach dem schließenden Anführungszeichen fehlt ein Komma vor dem Trägersatz mit „${m.verb}“.`,
              en: `A comma is missing after the closing quotation mark before the carrier clause with “${m.verb}”.`,
            }
        : null,
  },
  'OG-DE-KOMMA-0007': {
    kurz: { de: 'Komma vor der Infinitivgruppe fehlt.', en: 'Comma before the infinitive group is missing.' },
    waehle: (m) =>
      m.anchor && m.pronoun
        ? {
            id: 'OG-TPL-KOMMA-VERW-0007-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma vor der erweiterten Infinitivgruppe, die auf „${m.pronoun}“ bezogen ist.`,
            en: `A comma is missing after “${m.anchor}” before the extended infinitive group that refers back to “${m.pronoun}”.`,
          }
        : null,
  },
  // M4-D13 (vorbehaltlich C0): Vorlagen der Regeln 0008 bis 0012 am Blockende.
  'OG-DE-KOMMA-0008': {
    kurz: {
      de: 'Komma nach der Apposition oder dem Einschub fehlt.',
      en: 'Comma after the apposition or parenthesis is missing.',
    },
    waehle: (m) =>
      m.anchor && m.verb && m.structure === 'parenthesis' && m.verb2
        ? {
            id: 'OG-TPL-KOMMA-APP-0008-B',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Der Einschub mit „${m.verb}“ endet dort, „${m.verb2}“ setzt den Satz fort.`,
            en: `A comma is missing after “${m.anchor}”: the parenthesis with “${m.verb}” ends there, and “${m.verb2}” continues the sentence.`,
          }
        : m.anchor && m.verb && m.structure === 'apposition'
          ? {
              id: 'OG-TPL-KOMMA-APP-0008-A',
              de: `Hinter „${m.anchor}“ fehlt ein Komma: Die Apposition endet dort, „${m.verb}“ setzt den Satz fort.`,
              en: `A comma is missing after “${m.anchor}”: the apposition ends there, and “${m.verb}” continues the sentence.`,
            }
          : m.anchor && m.verb && m.structure === 'apposition-restrictive'
            ? {
                id: 'OG-TPL-KOMMA-APP-0008-C',
                de: `Hinter „${m.anchor}“ fehlt ein Komma: Der Eigenname nach der charakterisierenden Phrase ist ein Zusatz, „${m.verb}“ setzt den Satz fort.`,
                en: `A comma is missing after “${m.anchor}”: the proper name after the characterising phrase is an apposition, and “${m.verb}” continues the sentence.`,
              }
            : null,
  },
  'OG-DE-KOMMA-0009': {
    kurz: { de: 'Komma zwischen den Pluralnomen fehlt.', en: 'Comma between the plural nouns is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-AUF-0009-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Die gleichrangigen Nomen der Reihung werden durch Komma getrennt; nur „${m.conjunction}“ vor dem letzten Glied bleibt ohne Komma.`,
            en: `A comma is missing after “${m.anchor}”: the equal-ranking nouns of the series are separated by commas; only “${m.conjunction}” before the last item has none.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0010': {
    kurz: { de: 'Komma nach der Anrede fehlt.', en: 'Comma after the form of address is missing.' },
    waehle: (m) =>
      m.anchor && m.verb && m.structure === 'pronoun'
        ? {
            id: 'OG-TPL-KOMMA-ANR-0010-A',
            de: `Hinter der Anrede „${m.anchor}“ fehlt ein Komma, bevor „${m.verb}“ den Satz fortsetzt.`,
            en: `A comma is missing after the form of address “${m.anchor}” before “${m.verb}” continues the sentence.`,
          }
        : m.anchor && m.verb && m.structure === 'greeting'
          ? {
              id: 'OG-TPL-KOMMA-ANR-0010-C',
              de: `Der Name „${m.anchor}“ steht nach dem Gruß als Anrede. Hinter dem Namen fehlt ein Komma, bevor „${m.verb}“ den Satz fortsetzt.`,
              en: `The name “${m.anchor}” follows the greeting as a form of address. A comma is missing after the name before “${m.verb}” continues the sentence.`,
            }
          : m.anchor && m.verb
            ? {
                id: 'OG-TPL-KOMMA-ANR-0010-B',
                de: `Hinter der Anrede „${m.anchor}“ fehlt ein Komma vor dem Imperativ „${m.verb}“.`,
                en: `A comma is missing after the form of address “${m.anchor}” before the imperative “${m.verb}”.`,
              }
            : null,
  },
  'OG-DE-KOMMA-0011': {
    kurz: { de: 'Komma nach dem Vordersatz fehlt.', en: 'Comma after the fronted clause is missing.' },
    waehle: (m) =>
      m.structure === 'objektsatz' && m.anchor && m.pronoun && m.verb
        ? {
            id: 'OG-TPL-KOMMA-UNE-0011-B',
            de: `Hinter „${m.anchor}“ fehlt ein Komma: Nach einem Verb des Meinens oder Sagens folgt ein Objektsatz ohne Einleitung, der mit „${m.pronoun} ${m.verb}“ beginnt.`,
            en: `A comma is missing after “${m.anchor}”: after a verb of thinking or saying, a clause without an introducer follows, beginning with “${m.pronoun} ${m.verb}”.`,
          }
        : m.anchor && m.verb
          ? {
              id: 'OG-TPL-KOMMA-UNE-0011-A',
              de: `Hinter „${m.anchor}“ fehlt ein Komma: Der Vordersatz endet dort, „${m.verb}“ beginnt den Hauptsatz.`,
              en: `A comma is missing after “${m.anchor}”: the fronted clause ends there, and “${m.verb}” begins the main clause.`,
            }
          : null,
  },
  'OG-DE-KOMMA-0012': {
    kurz: { de: 'Komma steht unzulässig.', en: 'Comma is not permitted here.' },
    waehle: (m) =>
      m.structure === 'phrase-coordination' && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-UNZ-0012-B',
            de: `Vor „${m.conjunction}“ steht kein Komma, weil die Reihung aus Wortgruppen besteht; das Komma nach „${m.anchor}“ ist unzulässig.`,
            en: `No comma is used before “${m.conjunction}” in a series of phrases; the comma after “${m.anchor}” is not permitted.`,
          }
        : m.structure === 'subject-predicate' && m.anchor && m.verb
          ? {
              id: 'OG-TPL-KOMMA-UNZ-0012-A',
              de: `Zwischen „${m.anchor}“ und dem Prädikat „${m.verb}“ steht kein Komma: Das Komma ist unzulässig.`,
              en: `No comma is used between “${m.anchor}” and the predicate “${m.verb}”: the comma is not permitted.`,
            }
          : null,
  },
  // <<< KOMMA
  // >>> KONTEXT (M2-D5)
  'OG-DE-KONTEXT-0001': {
    kurz: { de: '„das“ statt „dass“ vor dem Nebensatz.', en: '“das” instead of “dass” before the subordinate clause.' },
    // GL-P3: Hinweis „es, das“ (Bedeutung entscheidet); ohne Wahrscheinlichkeitswort.
    waehle: (m) =>
      m.bedeutung === 'offen' && m.conjunction
        ? {
            id: 'OG-TPL-KONTEXT-0001-B',
            de: `„${m.conjunction}“ ist hier entweder das Relativpronomen zum Bezug „${m.anchor ?? ''}“ oder die Konjunktion „dass“. Entscheidend ist die Bedeutung des Satzes.`,
            en: `“${m.conjunction}” here is either the relative pronoun referring to “${m.anchor ?? ''}” or the conjunction “dass”. The meaning of the sentence decides.`,
            kurz: { de: '„das“ oder „dass“: die Bedeutung entscheidet.', en: '“das” or “dass”: the meaning decides.' },
          }
        : m.conjunction && m.verb && m.structure === 'konsekutiv'
          ? {
              id: 'OG-TPL-KONTEXT-0001-C',
              de: `Vor „${m.conjunction}“ fehlt ein Komma. Nach „so ${m.anchor ?? ''}“ leitet „dass“ einen Folgesatz mit Verbletzt ein (Konsekutivsatz), z. B. „Er war so klein, dass alle lachten.“`,
              en: `A comma is missing before “${m.conjunction}”. After “so ${m.anchor ?? ''}” the conjunction “dass” introduces a consequence clause with the verb at the end, for example “He was so small that everyone laughed.”`,
              kurz: {
                de: 'Komma und „dass“ statt „das“ nach „so …“ fehlen.',
                en: '“dass” instead of “das” after “so …”, with a comma.',
              },
            }
          : m.conjunction && m.verb
            ? {
                id: 'OG-TPL-KONTEXT-0001-A',
                de: `„${m.conjunction}“ leitet hier einen Nebensatz mit Verbletzt ein. Gemeint ist die Konjunktion „dass“, denn „das“ passt hier weder als Artikel noch als Relativpronomen.`,
                en: `“${m.conjunction}” introduces a subordinate clause with the verb at the end. The conjunction “dass” is meant, because “das” fits neither as an article nor as a relative pronoun here.`,
              }
            : null,
  },
  'OG-DE-KONTEXT-0002': {
    kurz: { de: '„dass“ statt „das“.', en: '“dass” instead of “das”.' },
    // GL-P3: Hinweis Artikel nach Komma (Bedeutung entscheidet).
    waehle: (m) =>
      m.bedeutung === 'offen' && m.conjunction && m.structure === 'artikel'
        ? {
            id: 'OG-TPL-KONTEXT-0002-C',
            de: `„${m.conjunction}“ steht hier nach einem Komma vor dem Nomen „${m.subject ?? ''}“. Gemeint ist entweder der Artikel „das“ oder die Konjunktion „dass“ mit fehlendem Verb; entscheidend ist die Bedeutung des Satzes.`,
            en: `“${m.conjunction}” stands here after a comma before the noun “${m.subject ?? ''}”. Either the article “das” is meant, or the conjunction “dass” with a missing verb; the meaning of the sentence decides.`,
            kurz: { de: '„dass“ oder „das“: die Bedeutung entscheidet.', en: '“dass” or “das”: the meaning decides.' },
          }
        : m.conjunction && m.structure === 'artikel'
          ? {
              id: 'OG-TPL-KONTEXT-0002-A',
              de: `„${m.conjunction}“ steht hier als Artikel vor dem sächlichen Nomen „${m.subject ?? ''}“; der Artikel wird „das“ geschrieben.`,
              en: `“${m.conjunction}” is an article here, before the neuter noun “${m.subject ?? ''}”; the article is written “das”.`,
            }
          : m.conjunction && m.structure === 'demonstrativ'
            ? {
                id: 'OG-TPL-KONTEXT-0002-B',
                de: `„${m.conjunction}“ ist hier das Demonstrativpronomen „das“, denn danach folgt kein Nebensatz mit Verbletzt.`,
                en: `“${m.conjunction}” is the demonstrative pronoun “das” here, because no subordinate clause with the verb at the end follows.`,
              }
            : null,
  },
  'OG-DE-KONTEXT-0003': {
    kurz: { de: '„seit“ statt „seid“ (Verbform).', en: '“seit” instead of “seid” (verb form).' },
    waehle: (m) =>
      m.conjunction && m.structure === 'frage'
        ? {
            id: 'OG-TPL-KONTEXT-0003-A',
            de: `„${m.conjunction}“ steht am Satzanfang vor dem Subjekt „${m.subject ?? ''}“. Gemeint ist die Verbform „seid“ von „sein“.`,
            en: `“${m.conjunction}” stands at the start of the sentence before the subject “${m.subject ?? ''}”. The verb form “seid” of “sein” is meant.`,
          }
        : m.conjunction && m.structure === 'verbzweit'
          ? {
              id: 'OG-TPL-KONTEXT-0003-B',
              de: `„${m.conjunction}“ folgt auf das Subjekt „${m.subject ?? ''}“. Gemeint ist die Verbform „seid“ von „sein“.`,
              en: `“${m.conjunction}” follows the subject “${m.subject ?? ''}”. The verb form “seid” of “sein” is meant.`,
            }
          : m.conjunction && m.structure === 'imperativ'
            ? {
                id: 'OG-TPL-KONTEXT-0003-C',
                de: `„${m.conjunction}“ ist hier der Imperativ Plural „seid“ von „sein“.`,
                en: `“${m.conjunction}” is the plural imperative “seid” of “sein” here.`,
              }
            : null,
  },
  'OG-DE-KONTEXT-0004': {
    kurz: {
      de: '„seid“ statt „seit“ (Zeitangabe oder Nebensatz).',
      en: '“seid” instead of “seit” (time phrase or clause).',
    },
    waehle: (m) =>
      m.conjunction && m.structure === 'zeit'
        ? {
            id: 'OG-TPL-KONTEXT-0004-A',
            de: `„${m.conjunction}“ hat hier kein Subjekt „ihr“ und steht vor einer Zeitangabe. Gemeint ist die Präposition oder Konjunktion „seit“.`,
            en: `“${m.conjunction}” has no subject “ihr” here and stands before a time phrase. The preposition or conjunction “seit” is meant.`,
          }
        : m.conjunction && m.structure === 'subjunktion'
          ? {
              id: 'OG-TPL-KONTEXT-0004-B',
              de: `„${m.conjunction}“ leitet hier einen Nebensatz mit Verbletzt ein. Gemeint ist die Konjunktion „seit“.`,
              en: `“${m.conjunction}” introduces a subordinate clause with the verb at the end here. The conjunction “seit” is meant.`,
            }
          : null,
  },
  // M4-D11 (vorbehaltlich C0): Vorlagen der Regeln 0005 bis 0008 am Blockende.
  'OG-DE-KONTEXT-0005': {
    kurz: {
      de: '„den“ statt „denn“ oder „denn“ statt „den“.',
      en: '“den” instead of “denn”, or “denn” instead of “den”.',
    },
    waehle: (m) =>
      m.conjunction === 'den' && m.subject && m.verb
        ? {
            id: 'OG-TPL-KONTEXT-0005-A',
            de: `„den“ leitet hier einen Nebensatz mit „${m.subject}“ und dem Verb „${m.verb}“ ein. Gemeint ist die Konjunktion „denn“.`,
            en: `“den” introduces a clause with “${m.subject}” and the verb “${m.verb}” here. The conjunction “denn” is meant.`,
          }
        : m.conjunction === 'denn' && m.subject && m.expected === 'den'
          ? {
              id: 'OG-TPL-KONTEXT-0005-B',
              de: `„denn“ steht hier vor dem Nomen „${m.subject}“, und im Teilsatz gibt es kein Verb. Gemeint ist der Artikel „den“.`,
              en: `“denn” stands before the noun “${m.subject}” here, and the clause has no verb. The article “den” is meant.`,
            }
          : null,
  },
  'OG-DE-KONTEXT-0006': {
    kurz: {
      de: '„war“ statt „wahr“ oder „wahr“ statt „war“.',
      en: '“war” instead of “wahr”, or “wahr” instead of “war”.',
    },
    waehle: (m) =>
      m.structure === 'praedikativ' && m.verb
        ? {
            id: 'OG-TPL-KONTEXT-0006-A',
            de: `„war“ steht hier am Satzende als Prädikat nach „${m.verb}“. Gemeint ist das Adjektiv „wahr“, denn „war“ ist die Verbform von „sein“.`,
            en: `“war” stands here as the predicate at the end of the sentence after “${m.verb}”. The adjective “wahr” is meant, because “war” is a form of “sein”.`,
          }
        : m.structure === 'verbform' && m.subject
          ? {
              id: 'OG-TPL-KONTEXT-0006-B',
              de: `„wahr“ folgt hier auf das Subjekt „${m.subject}“ und hat keine Verbform. Gemeint ist die Verbform „war“ von „sein“.`,
              en: `“wahr” follows the subject “${m.subject}” here and has no verb form. The verb form “war” of “sein” is meant.`,
            }
          : null,
  },
  'OG-DE-KONTEXT-0007': {
    kurz: { de: '„wen“ statt „wenn“ vor einer finiten Verbform.', en: '“wen” instead of “wenn” before a finite verb.' },
    waehle: (m) =>
      m.conjunction && m.verb
        ? {
            id: 'OG-TPL-KONTEXT-0007-A',
            de: `„${m.conjunction}“ steht hier direkt vor dem Verb „${m.verb}“ und leitet keinen Nebensatz ein. Gemeint ist eine Frage: „wen“ nach einer Person oder „wann“ nach der Zeit.`,
            en: `“${m.conjunction}” stands directly before the verb “${m.verb}” and introduces no subordinate clause. A question is meant: “wen” asks for a person, “wann” for a time.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0008': {
    kurz: { de: '„Sie“ statt „sie“ in der Anrede.', en: '“Sie” instead of “sie” in the form of address.' },
    // GL-P3: Hinweise (Bedeutung entscheidet) für Punkt, Frage in direkter Rede und Briefkontext.
    waehle: (m) =>
      m.pronoun && m.verb && m.structure === 'imperativ' && m.bedeutung === 'offen'
        ? {
            id: 'OG-TPL-KONTEXT-0008-D',
            de: `„${m.pronoun}“ steht nach dem Verb „${m.verb}“ am Satzanfang. Ist eine Aufforderung an eine Person gemeint, wird „Sie“ großgeschrieben. Ist eine Frage über andere Personen gemeint, bleibt „${m.pronoun}“ klein; dann fehlt das Fragezeichen.`,
            en: `“${m.pronoun}” stands after the verb “${m.verb}” at the start of the sentence. If a person is addressed, “Sie” is capitalised. If a question about other people is meant, “${m.pronoun}” stays lower case and the question mark is missing.`,
            kurz: { de: '„Sie“ oder „sie“: die Bedeutung entscheidet.', en: '“Sie” or “sie”: the meaning decides.' },
          }
        : m.pronoun && m.verb && m.structure === 'imperativ'
          ? {
              id: 'OG-TPL-KONTEXT-0008-A',
              de: `In der Anrede wird das Pronomen großgeschrieben: „Sie“ statt „${m.pronoun}“ nach dem Verb „${m.verb}“ am Satzanfang.`,
              en: `In the form of address the pronoun is capitalised: “Sie” instead of “${m.pronoun}” after the verb “${m.verb}” at the start of the sentence.`,
            }
          : m.pronoun && m.verb && m.structure === 'frage' && m.bedeutung === 'offen'
            ? {
                id: 'OG-TPL-KONTEXT-0008-B',
                de: `In der direkten Rede steht „${m.pronoun}“ mit dem Verb „${m.verb}“ und einer Anredeform in der Satzmitte. Ist die angesprochene Person gemeint, wird „Sie“ großgeschrieben. Bezieht sich „${m.pronoun}“ auf andere Personen, bleibt es klein.`,
                en: `In direct speech “${m.pronoun}” with the verb “${m.verb}” stands next to a form of address in the middle of the sentence. If the person addressed is meant, “Sie” is capitalised. If “${m.pronoun}” refers to other people, it stays lower case.`,
                kurz: {
                  de: '„Sie“ oder „sie“: die Bedeutung entscheidet.',
                  en: '“Sie” or “sie”: the meaning decides.',
                },
              }
            : m.pronoun && m.verb && m.structure === 'frage'
              ? {
                  id: 'OG-TPL-KONTEXT-0008-B',
                  de: `In der direkten Rede ist „${m.pronoun}“ hier die Anrede: „Sie“ wird großgeschrieben, auch wenn das Verb „${m.verb}“ im Plural steht.`,
                  en: `In direct speech “${m.pronoun}” is the form of address here: “Sie” is capitalised even though the verb “${m.verb}” is in the plural.`,
                }
              : m.pronoun && m.structure === 'brief' && m.anchor && m.expected
                ? {
                    // M5-D11c, GL-P3: Hinweis im Briefkontext (Bedeutung entscheidet, Pronomen kann sich auf andere Personen beziehen).
                    id: 'OG-TPL-KONTEXT-0008-C',
                    de: `In der Anrede „${m.anchor}“ ist „${m.pronoun}“ eine Anredeform. Bezieht sich „${m.pronoun}“ auf die angesprochene Person: „${m.expected}“ wird großgeschrieben. Bezieht es sich auf andere Personen, bleibt es klein.`,
                    en: `In the form of address “${m.anchor}” “${m.pronoun}” is a form of address. If “${m.pronoun}” refers to the person addressed, “${m.expected}” is capitalised; if it refers to other people, it stays lower case.`,
                    kurz: {
                      de: '„Sie“ oder „sie“: die Bedeutung entscheidet.',
                      en: '“Sie” or “sie”: the meaning decides.',
                    },
                  }
                : null,
  },
  // <<< KONTEXT
  // >>> KASUS/VERB (M2-D6)
  'OG-DE-KASUS-0001': {
    kurz: { de: 'Objekt im Dativ fehlt.', en: 'Dative object is missing.' },
    waehle: (m) =>
      m.verb && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0001-A',
            de: `Das Verb „${m.verb}“ verlangt ein Dativobjekt: statt „${m.anchor}“ steht „${m.expected}“.`,
            en: `The verb “${m.verb}” takes a dative object: “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0001': {
    kurz: { de: 'Hilfsverb „sein“ statt „haben“.', en: '“sein” instead of “haben” as auxiliary verb.' },
    waehle: (m) =>
      m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-VERB-0001-A',
            de: `„${m.verb2}“ ist ein transitives Partizip mit Akkusativobjekt; das Perfekt bildet sich mit „haben“, also „${m.expected}“ statt „${m.verb}“.`,
            en: `“${m.verb2}” is a transitive participle with an accusative object; its perfect is formed with “haben”, so “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0002': {
    kurz: { de: 'Hilfsverb „haben“ statt „sein“.', en: '“haben” instead of “sein” as auxiliary verb.' },
    waehle: (m) =>
      m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-VERB-0002-A',
            de: `„${m.verb2}“ bildet das Perfekt mit „sein“; statt „${m.verb}“ steht „${m.expected}“.`,
            en: `“${m.verb2}” forms the perfect with “sein”; “${m.expected}” is used instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0002': {
    kurz: { de: 'Objekt im Akkusativ fehlt.', en: 'Accusative object is missing.' },
    waehle: (m) =>
      m.verb && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0002-A',
            de: `Das Verb „${m.verb}“ verlangt ein Akkusativobjekt: statt „${m.anchor}“ steht „${m.expected}“.`,
            en: `The verb “${m.verb}” takes an accusative object: “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0003': {
    kurz: { de: 'Kasus nach Präposition falsch.', en: 'Case after the preposition is wrong.' },
    waehle: (m) =>
      m.conjunction && m.anchor && m.expected && m.structure
        ? {
            id: 'OG-TPL-KASUS-0003-A',
            de: `Die Präposition „${m.conjunction}“ verlangt ${m.structure}: statt „${m.anchor}“ steht „${m.expected}“.`,
            en: `The preposition “${m.conjunction}” takes ${{ 'den Dativ': 'the dative', 'den Akkusativ': 'the accusative', 'den Genitiv': 'the genitive' }[m.structure] ?? 'the required case'}: “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0003': {
    kurz: { de: 'Falsche Partizipform.', en: 'Wrong past participle.' },
    waehle: (m) =>
      m.verb && m.verb2 && m.expected && m.structure
        ? {
            id:
              m.structure === 'stammform'
                ? 'OG-TPL-VERB-0003-A'
                : m.structure === 'vorsilbe'
                  ? 'OG-TPL-VERB-0003-B'
                  : 'OG-TPL-VERB-0003-C',
            de:
              m.structure === 'stammform'
                ? `Das Partizip Perfekt von „${m.verb2}“ lautet „${m.expected}“; „${m.verb}“ ist die schwache Bildung eines starken Verbs.`
                : m.structure === 'vorsilbe'
                  ? `„${m.verb2}“ hat eine feste Vorsilbe: das Partizip steht ohne ge-, also „${m.expected}“ statt „${m.verb}“.`
                  : `Bei trennbarer Vorsilbe steht das Partizip mit ge- zwischen Vorsilbe und Stamm und endet auf -t: „${m.expected}“ statt „${m.verb}“.`,
            en:
              m.structure === 'stammform'
                ? `The past participle of “${m.verb2}” is “${m.expected}”; “${m.verb}” is a weak formation of a strong verb.`
                : m.structure === 'vorsilbe'
                  ? `“${m.verb2}” has an inseparable prefix: the participle has no “ge-”, so “${m.expected}” is used instead of “${m.verb}”.`
                  : `With a separable prefix the participle has “ge-” between prefix and stem and ends in “-t”: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0004': {
    kurz: { de: 'Partizip statt Infinitiv bei „lassen“.', en: 'Participle instead of infinitive with “lassen”.' },
    waehle: (m) =>
      m.verb && m.verb2 && m.expected && m.structure === 'ersatzinfinitiv'
        ? {
            id: 'OG-TPL-VERB-0004-A',
            de: `Nach „${m.verb2}“ steht bei „lassen“ der Infinitiv statt des Partizips: „${m.expected}“ statt „${m.verb}“.`,
            en: `After “${m.verb2}”, “lassen” takes the infinitive instead of the participle: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0005': {
    kurz: {
      de: '„zu“ steht im Infinitiv an der falschen Stelle.',
      en: '“zu” is misplaced in the infinitive with a separable particle.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.conjunction
        ? {
            id: 'OG-TPL-VERB-0005-A',
            de: `„${m.anchor}“ wird zusammengeschrieben: „${m.expected}“. Das „zu“ gehört in den Infinitiv nach der Verbpartikel „${m.conjunction}“.`,
            en: `“${m.anchor}” is written together: “${m.expected}”. The “zu” belongs inside the infinitive after the separable particle “${m.conjunction}”.`,
          }
        : null,
  },
  // <<< KASUS/VERB
  // >>> ZEICHEN (M4-D12)
  'OG-DE-ZEICHEN-0001': {
    kurz: {
      de: 'Gedankenstrich ohne zweiten Strich vor der Verbpartikel.',
      en: 'Dash not closed before the verb particle.',
    },
    waehle: (m) =>
      m.verb && m.verb2
        ? {
            id: 'OG-TPL-ZEICHEN-0001-A',
            de: `Der Gedankenstrich öffnet einen Einschub, der vor „${m.verb2}“ nicht geschlossen wird. Das Verb „${m.verb}“ und die Verbpartikel „${m.verb2}“ gehören zusammen; vor „${m.verb2}“ steht deshalb ein zweiter Gedankenstrich.`,
            en: `The dash opens an aside that is not closed before “${m.verb2}”. The verb “${m.verb}” and the separable particle “${m.verb2}” belong together, so a second dash belongs before “${m.verb2}”.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0002': {
    kurz: {
      de: 'Frage endet mit Punkt statt Fragezeichen.',
      en: 'Question ends with a full stop instead of a question mark.',
    },
    waehle: (m) => {
      if (m.pronoun)
        return {
          id: 'OG-TPL-ZEICHEN-0002-A',
          de: `„${m.verb}“ steht am Satzanfang, gefolgt von „${m.pronoun}“. Das ist eine Entscheidungsfrage und endet mit einem Fragezeichen.`,
          en: `“${m.verb}” stands at the beginning of the sentence, followed by “${m.pronoun}”. This is a yes-or-no question and ends with a question mark.`,
        };
      if (m.anchor && m.verb)
        return {
          id: 'OG-TPL-ZEICHEN-0002-B',
          de: `„${m.anchor}“ leitet eine Frage ein, und das Verb „${m.verb}“ steht an zweiter Stelle. Eine direkte Frage endet mit einem Fragezeichen.`,
          en: `“${m.anchor}” introduces a question, and the verb “${m.verb}” stands in second position. A direct question ends with a question mark.`,
        };
      return null;
    },
  },
  'OG-DE-ZEICHEN-0003': {
    kurz: { de: 'Runde Klammer im Absatz ungepaart.', en: 'Round bracket not paired in the paragraph.' },
    waehle: (m) =>
      m.expected === ')'
        ? {
            id: 'OG-TPL-ZEICHEN-0003-A',
            de: 'Die öffnende Klammer „(“ wird im Absatz nicht geschlossen. Klammern sind immer paarig; die schließende Klammer „)“ fehlt.',
            en: 'The opening bracket “(” is not closed in the paragraph. Brackets always come in pairs; the closing bracket “)” is missing.',
          }
        : m.expected === '('
          ? {
              id: 'OG-TPL-ZEICHEN-0003-B',
              de: 'Die schließende Klammer „)“ hat im Absatz keine öffnende Klammer. Klammern sind immer paarig; die öffnende Klammer „(“ fehlt.',
              en: 'The closing bracket “)” has no opening bracket in the paragraph. Brackets always come in pairs; the opening bracket “(” is missing.',
            }
          : null,
  },
  'OG-DE-ZEICHEN-0004': {
    kurz: { de: 'Doppelpunkt vor der Aufzählung fehlt.', en: 'Colon before the list is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0004-A',
            de: `„${m.anchor}“ kündigt die folgende Aufzählung an. Eine Ankündigung leitet man mit einem Doppelpunkt ein, nicht mit einem Punkt.`,
            en: `“${m.anchor}” announces the list that follows. An announcement is introduced with a colon, not a full stop.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0005': {
    kurz: {
      de: 'Vollständiger Satz ohne Schlusszeichen am Absatzende.',
      en: 'Complete sentence without a final mark at the end of the paragraph.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0005-A',
            de: `Der Absatz endet mit „${m.anchor}“ ohne Schlusszeichen. Ein vollständiger Satz wird mit einem Punkt, Ausrufe- oder Fragezeichen abgeschlossen.`,
            en: `The paragraph ends with “${m.anchor}” without a final mark. A complete sentence is closed with a full stop, exclamation mark or question mark.`,
          }
        : null,
  },
  // GL-2a (vorbehaltlich C0): Vorlagen am Blockende.
  'OG-DE-ZEICHEN-0006': {
    kurz: {
      de: 'Satz nach dem Doppelpunkt beginnt klein.',
      en: 'Sentence after the colon starts with a lowercase letter.',
    },
    waehle: (m) =>
      m.anchor && m.verb
        ? {
            id: 'OG-TPL-ZEICHEN-0006-A',
            de: `Nach dem Doppelpunkt folgt ein vollständiger Satz („${m.anchor} ${m.verb} …“). Ein angekündigter Satz beginnt mit einem großen Anfangsbuchstaben; kleingeschrieben wird nur bei Wortgruppen.`,
            en: `The colon is followed by a complete sentence (“${m.anchor} ${m.verb} …”). An announced sentence begins with a capital letter; lowercase is used only for word groups.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0007': {
    kurz: { de: 'Doppelpunkt trennt eine Reihung.', en: 'Colon separates a series.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0007-A',
            de: `Der Doppelpunkt steht vor „${m.anchor}“, das eine Reihung fortsetzt. Ist die Einheit vor dem Doppelpunkt grammatisch vollständig mit der folgenden verbunden, steht kein Doppelpunkt.`,
            en: `The colon stands before “${m.anchor}”, which continues a series. If the unit before the colon is grammatically complete with what follows, no colon is used.`,
          }
        : null,
  },
  // GL-2a (Runde 1, vorbehaltlich C0): Vorlagen 0008 bis 0012 am Blockende.
  'OG-DE-ZEICHEN-0008': {
    kurz: {
      de: 'Ergänzungsstrich fehlt vor dem gemeinsamen Wortteil.',
      en: 'Supplementary dash missing before the shared word element.',
    },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-ZEICHEN-0008-A',
            de: `„${m.anchor}“ ist ein gemeinsamer Wortteil der Koordination mit „${m.conjunction}“. Der Ergänzungsstrich verbindet ihn mit dem ersten Wortteil: „-${m.anchor}“.`,
            en: `“${m.anchor}” is a shared word element of the coordination with “${m.conjunction}”. A supplementary dash joins it to the first element: “-${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0009': {
    kurz: { de: 'Apostroph ist falsch oder fehlt.', en: 'Apostrophe is wrong or missing.' },
    waehle: (m) =>
      m.anchor && m.structure === 'genitive-apostrophe'
        ? {
            id: 'OG-TPL-ZEICHEN-0009-A',
            de: `Bei „${m.anchor}“ steht kein Genitivapostroph: Ein artikelloser Eigenname erhält ihn nur in einer Gesamtkonstruktion, hier folgt ein Personen- oder Besitznomen.`,
            en: `“${m.anchor}” takes no genitive apostrophe: an article-less proper name takes one only in a whole-name construction, and here a person or possession noun follows.`,
          }
        : m.anchor && m.structure === 'contraction'
          ? {
              id: 'OG-TPL-ZEICHEN-0009-B',
              de: `Nach „${m.anchor}“ steht ein eigenständiges „s“. Die Verschmelzung von „es“ schreibt man mit Apostroph: „’s“.`,
              en: `After “${m.anchor}” stands a separate “s”. The contraction of “es” is written with an apostrophe: “’s”.`,
            }
          : null,
  },
  'OG-DE-ZEICHEN-0010': {
    kurz: {
      de: 'Wörtliche Rede nach dem Doppelpunkt ohne Anführungszeichen.',
      en: 'Direct speech after the colon without quotation marks.',
    },
    waehle: (m) =>
      m.anchor && m.structure === 'speech-colon'
        ? {
            id: 'OG-TPL-ZEICHEN-0010-A',
            de: `Nach dem Trägersatz „${m.anchor}:“ folgt wörtliche Rede. Die angeführte Einheit steht in Anführungszeichen.`,
            en: `After the introductory clause “${m.anchor}:” comes direct speech. The quoted unit is set in quotation marks.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0011': {
    kurz: {
      de: 'Doppelte Anführungszeichen innerhalb einer Anführung.',
      en: 'Double quotation marks inside a quotation.',
    },
    waehle: (m) =>
      m.structure === 'nested-quote'
        ? {
            id: 'OG-TPL-ZEICHEN-0011-A',
            de: 'Innerhalb einer Anführung steht eine weitere Anführung. Sie steht in der Regel in halben Anführungszeichen (‚…‘).',
            en: 'A quotation inside a quotation is in the rule set in single quotation marks (‚…‘).',
          }
        : null,
  },
  'OG-DE-ZEICHEN-0012': {
    kurz: {
      de: 'Abkürzungspunkt fehlt bei konventionalisierter Kürzung.',
      en: 'Abbreviation full stop missing for a conventional abbreviation.',
    },
    waehle: (m) =>
      m.anchor && m.structure === 'abbreviation'
        ? {
            id: 'OG-TPL-ZEICHEN-0012-A',
            de: `„${m.anchor}“ ist eine konventionalisierte Kürzung und wird mit Abkürzungspunkt geschrieben: „${m.anchor}.“.`,
            en: `“${m.anchor}” is a conventional abbreviation and is written with an abbreviation full stop: “${m.anchor}.”.`,
          }
        : null,
  },
  // <<< ZEICHEN
  // >>> ORTHO-KONTEXT (GL-3)
  'OG-DE-ORTHO-0001': {
    kurz: { de: 'Satzanfang wird großgeschrieben.', en: 'The sentence start is capitalised.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'satzanfang'
        ? {
            id: 'OG-TPL-ORTHO-0001-A',
            de: `Das erste Wort eines selbstständigen Satzes wird großgeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The first word of an independent sentence is capitalised: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : m.anchor && m.expected && m.structure === 'redeanfang'
          ? {
              id: 'OG-TPL-ORTHO-0001-B',
              de: `Das erste Wort der wörtlichen Rede nach dem Doppelpunkt wird großgeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
              en: `The first word of direct speech after the colon is capitalised: “${m.expected}” instead of “${m.anchor}”.`,
            }
          : null,
  },
  'OG-DE-ORTHO-0002': {
    kurz: { de: 'Infinitiv als Nomen wird großgeschrieben.', en: 'Infinitive used as a noun is capitalised.' },
    waehle: (m) =>
      m.verb && m.expected && m.structure === 'nominalverbindung'
        ? {
            id: 'OG-TPL-ORTHO-0002-B',
            de: `Die Verbindung aus Substantiv und Infinitiv wird als Nomen zusammengeschrieben: „${m.expected}“.`,
            en: `The noun and the infinitive are written together as one noun: “${m.expected}”.`,
          }
        : m.verb && m.expected && m.structure === 'nominalisiert'
          ? {
              id: 'OG-TPL-ORTHO-0002-A',
              de: `Der Infinitiv „${m.verb}“ wird als Nomen gebraucht und großgeschrieben: „${m.expected}“.`,
              en: `The infinitive “${m.verb}” is used as a noun and is capitalised: “${m.expected}”.`,
            }
          : null,
  },
  'OG-DE-ORTHO-0003': {
    kurz: {
      de: 'Tageszeit oder Wochentag wird richtig geschrieben.',
      en: 'Time-of-day or weekday is spelled correctly.',
    },
    waehle: (m) =>
      m.expected && m.structure === 'tageszeit-nomen'
        ? {
            id: 'OG-TPL-ORTHO-0003-A',
            de: `Ein Tageszeit-Nomen nach „${m.anchor}“ wird großgeschrieben: „${m.expected}“.`,
            en: `A time-of-day noun after “${m.anchor}” is capitalised: “${m.expected}”.`,
          }
        : m.expected && m.structure === 'tageszeit-adverb'
          ? {
              id: 'OG-TPL-ORTHO-0003-B',
              de: `Ein Wochentag als Adverb im Genitiv mitten im Satz wird kleingeschrieben: „${m.expected}“.`,
              en: `A weekday used as a genitive adverb in mid-sentence is written in lower case: “${m.expected}”.`,
            }
          : null,
  },
  'OG-DE-ORTHO-0004': {
    kurz: { de: '„Sie“ oder „Ihnen“ in der Anrede.', en: '“Sie” or “Ihnen” in the form of address.' },
    waehle: (m) =>
      m.pronoun && m.expected && m.structure === 'anrede'
        ? {
            id: 'OG-TPL-ORTHO-0004-A',
            de: `In der Anrede wird das Pronomen großgeschrieben: „${m.expected}“ statt „${m.pronoun}“.`,
            en: `In the form of address the pronoun is capitalised: “${m.expected}” instead of “${m.pronoun}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0005': {
    kurz: {
      de: 'Verbzusatz im Nebensatz zusammenschreiben.',
      en: 'Write the separable prefix together with the verb in a subordinate clause.',
    },
    waehle: (m) =>
      m.expected && m.structure === 'nebensatz'
        ? {
            id: 'OG-TPL-ORTHO-0005-A',
            de: `Im Nebensatz mit Endstellung des Verbs wird der Verbzusatz mit dem Verb zusammengeschrieben: „${m.expected}“.`,
            en: `In a subordinate clause with the verb at the end, the separable prefix is written together with the verb: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0006': {
    kurz: {
      de: 'Verbzusatz vor Infinitiv zusammenschreiben.',
      en: 'Write the separable prefix together with the infinitive.',
    },
    waehle: (m) =>
      m.expected && m.verb && m.structure === 'infinitiv'
        ? {
            id: 'OG-TPL-ORTHO-0006-A',
            de: `Im Infinitiv nach einem Modalverb wird der Verbzusatz mit dem Verb zusammengeschrieben: „${m.expected}“.`,
            en: `In an infinitive after a modal verb, the separable prefix is written together with the verb: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0007': {
    kurz: { de: 'Bindestrich nach der Ziffer fehlt.', en: 'A hyphen after the digit is missing.' },
    waehle: (m) =>
      m.anchor && m.verb && m.expected && m.structure === 'abkuerzung'
        ? {
            id: 'OG-TPL-ORTHO-0007-B',
            de: `Eine Abkürzung in Großbuchstaben und das folgende Substantiv werden mit Bindestrich verbunden: „${m.expected}“.`,
            en: `An abbreviation in capitals and the following noun are joined with a hyphen: “${m.expected}”.`,
          }
        : m.anchor && m.verb && m.expected && m.structure === 'ziffernwort'
          ? {
              id: 'OG-TPL-ORTHO-0007-A',
              de: `Eine Ziffer und ein Wortteil wie „${m.verb}“ werden mit Bindestrich verbunden: „${m.expected}“.`,
              en: `A digit and a word element such as “${m.verb}” are joined with a hyphen: “${m.expected}”.`,
            }
          : null,
  },
  'OG-DE-ORTHO-0008': {
    kurz: { de: '„leid“ wird kleingeschrieben.', en: '“leid” is written in lower case.' },
    waehle: (m) =>
      m.anchor && m.pronoun && m.structure === 'feste-wendung'
        ? {
            id: 'OG-TPL-ORTHO-0008-A',
            de: `In der festen Wendung „${m.anchor} ${m.pronoun} leid“ ist „leid“ ein Adjektiv und wird kleingeschrieben.`,
            en: `In the fixed phrase “${m.anchor} ${m.pronoun} leid” the word “leid” is an adjective and is written in lower case.`,
          }
        : null,
  },
  // <<< ORTHO-KONTEXT
  // >>> GL-2b (vorbehaltlich C0, G24): Vorlagen nur mit Merkmalen aus MERKMALE.
  'OG-DE-KONGRUENZ-0005': {
    kurz: { de: 'Schwaches Maskulinum: Endung -en fehlt.', en: 'Weak masculine noun: the ending -en is missing.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'n-deklination'
        ? {
            id: 'OG-TPL-KONGRUENZ-0005-A',
            de: `Schwache Maskulina wie „${m.anchor}“ lauten im Singular außer im Nominativ auf -en aus: „${m.expected}“.`,
            en: `Weak masculine nouns such as “${m.anchor}” take -en in the singular outside the nominative: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0008': {
    kurz: { de: 'Apposition im falschen Kasus.', en: 'Apposition in the wrong case.' },
    waehle: (m) =>
      m.anchor &&
      m.expected &&
      m.subject &&
      m.conjunction &&
      (m.structure === 'apposition-dativ' || m.structure === 'apposition-akkusativ')
        ? {
            id: m.structure === 'apposition-dativ' ? 'OG-TPL-KONGRUENZ-0008-A' : 'OG-TPL-KONGRUENZ-0008-B',
            de: `Die Apposition nimmt den Kasus von „${m.subject}“ auf, das nach „${m.conjunction}“ ${m.structure === 'apposition-dativ' ? 'im Dativ' : 'im Akkusativ'} steht: „${m.expected}“.`,
            en: `The apposition takes the case of “${m.subject}”, which follows “${m.conjunction}” in the ${m.structure === 'apposition-dativ' ? 'dative' : 'accusative'}: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0004': {
    kurz: { de: 'Präposition verlangt einen anderen Kasus.', en: 'Preposition requires another case.' },
    waehle: (m) =>
      m.anchor && m.conjunction && (m.structure === 'praep-akkusativ' || m.structure === 'praep-dativ')
        ? {
            id: m.structure === 'praep-akkusativ' ? 'OG-TPL-KASUS-0004-A' : 'OG-TPL-KASUS-0004-B',
            de: `Die Präposition „${m.conjunction}“ verlangt ${m.structure === 'praep-akkusativ' ? 'den Akkusativ' : 'den Dativ'} bei „${m.anchor}“.`,
            en: `The preposition “${m.conjunction}” requires the ${m.structure === 'praep-akkusativ' ? 'accusative' : 'dative'} for “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0005': {
    kurz: { de: 'Verb verlangt einen anderen Kasus.', en: 'Verb requires another case.' },
    waehle: (m) =>
      m.verb &&
      m.anchor &&
      (m.structure === 'verb-akkusativ-statt-genitiv' || m.structure === 'verb-akkusativ-statt-dativ')
        ? {
            id: m.structure === 'verb-akkusativ-statt-genitiv' ? 'OG-TPL-KASUS-0005-A' : 'OG-TPL-KASUS-0005-B',
            de: `„${m.verb}“ verlangt ${m.structure === 'verb-akkusativ-statt-genitiv' ? 'den Genitiv' : 'den Dativ'}, nicht den Akkusativ bei „${m.anchor}“.`,
            en: `“${m.verb}” requires the ${m.structure === 'verb-akkusativ-statt-genitiv' ? 'genitive' : 'dative'}, not the accusative at “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0006': {
    kurz: { de: 'Verb verlangt eine andere Präposition.', en: 'Verb requires another preposition.' },
    waehle: (m) =>
      m.verb && m.conjunction && m.expected && m.structure === 'verb-praeposition'
        ? {
            id: 'OG-TPL-KASUS-0006-A',
            de: `„${m.verb}“ verlangt die Präposition „${m.expected}“, nicht „${m.conjunction}“.`,
            en: `“${m.verb}” requires the preposition “${m.expected}”, not “${m.conjunction}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0007': {
    kurz: { de: 'Adjektiv verlangt eine andere Präposition.', en: 'Adjective requires another preposition.' },
    waehle: (m) =>
      m.anchor && m.conjunction && m.expected && m.structure === 'adjektiv-praeposition'
        ? {
            id: 'OG-TPL-KASUS-0007-A',
            de: `„${m.anchor}“ verlangt die Präposition „${m.expected}“, nicht „${m.conjunction}“.`,
            en: `“${m.anchor}” requires the preposition “${m.expected}”, not “${m.conjunction}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0008': {
    kurz: {
      de: 'Ziel verlangt Akkusativ nach der Wechselpräposition.',
      en: 'Destination requires accusative after the two-way preposition.',
    },
    waehle: (m) =>
      m.verb && m.conjunction && m.anchor && m.structure === 'wechsel-ort-statt-ziel'
        ? {
            id: 'OG-TPL-KASUS-0008-A',
            de: `Bei „${m.verb}“ mit Akkusativobjekt bezeichnet „${m.conjunction}“ mit Dativ den Ort; gemeint ist hier das Ziel bei „${m.anchor}“.`,
            en: `With “${m.verb}” and an accusative object, “${m.conjunction}” with the dative denotes the location; the destination is meant at “${m.anchor}”.`,
          }
        : null,
  },
  // <<< GL-2b
  // >>> GL-2c (vorbehaltlich C0, G24): Erklärungen aus den Merkmalen Verb, Hilfsverb-Infinitiv, Stellungsstruktur.
  'OG-DE-VERB-0006': {
    kurz: {
      de: 'Nach einem Modalverb steht der Infinitiv statt des Partizips.',
      en: 'After a modal verb the infinitive replaces the participle.',
    },
    waehle: (m) => {
      if (m.verb && m.expected && m.verb2 && m.structure === 'ersatzinfinitiv_modal') {
        return {
          id: 'OG-TPL-VERB-0006-A',
          de: `Nach dem Modalverb „${m.verb2}“ steht im Perfekt der Infinitiv „${m.expected}“ statt des Partizips „${m.verb}“ (Ersatzinfinitiv).`,
          en: `After the modal verb “${m.verb2}” the perfect uses the infinitive “${m.expected}” instead of the participle “${m.verb}” (replacement infinitive).`,
        };
      }
      // RA (GL2C-004): Dreiverbgruppe im Nebensatz, das finite Hilfsverb steht vor den Infinitiven.
      if (m.structure === 'dreiverbgruppe' && m.expected) {
        return {
          id: 'OG-TPL-VERB-0006-B',
          de: `Im Nebensatz steht das finite Hilfsverb vor den Infinitiven: „${m.expected}“.`,
          en: `In a subordinate clause the finite auxiliary comes before the infinitives: “${m.expected}”.`,
        };
      }
      // RA (GL2C-003, brauchen): Ersatzinfinitiv brauchen statt des Partizips.
      if (m.structure === 'ersatzinfinitiv_brauchen' && m.verb) {
        return {
          id: 'OG-TPL-VERB-0006-C',
          de: `Nach „haben … zu“ steht der Ersatzinfinitiv „brauchen“ statt des Partizips „${m.verb}“.`,
          en: `After “have … to” the replacement infinitive “brauchen” is used instead of the participle “${m.verb}”.`,
        };
      }
      return null;
    },
  },
  'OG-DE-VERB-0007': {
    kurz: {
      de: 'Der Imperativ dieses Verbs wechselt den Vokal (gib statt gebe).',
      en: 'The imperative of this verb changes the vowel (gib instead of gebe).',
    },
    waehle: (m) =>
      m.verb && m.expected && m.structure === 'imperativ'
        ? {
            id: 'OG-TPL-VERB-0007-A',
            de: `Die Imperativform zu „${m.verb}“ lautet „${m.expected}“ (e/i-Wechsel).`,
            en: `The imperative of “${m.verb}” is “${m.expected}” (vowel change from e to i).`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0001': {
    kurz: {
      de: 'Im Hauptsatz steht das finite Verb nicht an zweiter Stelle.',
      en: 'In the main clause the finite verb is not in second position.',
    },
    waehle: (m) =>
      m.pronoun && m.verb && m.expected && m.structure === 'v2-stellung'
        ? {
            id: 'OG-TPL-STELLUNG-0001-A',
            de: `Im Hauptsatz steht das finite Verb an zweiter Stelle, nach dem einen Vorfeldelement. „${m.pronoun}“ und „${m.verb}“ sind vertauscht; richtig ist „${m.expected}“.`,
            en: `In a main clause the finite verb stands in second position after the single fronted element. “${m.pronoun}” and “${m.verb}” are swapped; the correct form is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0002': {
    kurz: {
      de: 'Im Nebensatz steht das finite Verb nicht am Ende.',
      en: 'In the subordinate clause the finite verb is not at the end.',
    },
    waehle: (m) =>
      m.conjunction && m.verb && m.verb2 && m.expected && m.structure === 'vl-stellung'
        ? {
            id: 'OG-TPL-STELLUNG-0002-A',
            de: `Nach „${m.conjunction}“ steht das finite Verb „${m.verb}“ am Ende des Nebensatzes; richtig ist „${m.expected}“.`,
            en: `After “${m.conjunction}” the finite verb “${m.verb}” belongs at the end of the subordinate clause; the correct form is “${m.expected}”.`,
          }
        : null,
  },
  // <<< GL-2c
  // >>> GL-7b (Mehrwortfälle ORTHO, Vorlagen je Zweig; Hinweise ohne Wahrscheinlichkeitswort, G24).
  'OG-DE-ORTHO-0009': {
    kurz: { de: 'Feste Wendung: das Wort wird großgeschrieben.', en: 'Fixed phrase: the word is capitalised.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'feste-wendung'
        ? {
            id: 'OG-TPL-ORTHO-0009-A',
            de: `Die feste Wendung wird mit großgeschriebenem Substantiv geschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The fixed phrase takes a capitalised noun: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0010': {
    kurz: { de: 'Kürzung mit Punkt und Leerzeichen.', en: 'Abbreviation with full stops and a space.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'abkuerzung-leerzeichen'
        ? {
            id: 'OG-TPL-ORTHO-0010-A',
            de: `Diese Kürzung wird mit Punkt und Leerzeichen geschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This abbreviation is written with a full stop and a space: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : m.anchor && m.expected && m.structure === 'abkuerzung-typografie'
          ? {
              id: 'OG-TPL-ORTHO-0010-O',
              de: `Mit Leerzeichen zwischen den Punkten ist diese Kürzung ebenfalls üblich (Typografie): „${m.expected}“ statt „${m.anchor}“.`,
              en: `With a space between the full stops this abbreviation is also usual (typography): “${m.expected}” instead of “${m.anchor}”.`,
            }
          : null,
  },
  'OG-DE-ORTHO-0011': {
    kurz: { de: 'Maßeinheit: klein und ohne Punkt.', en: 'Unit symbol: lower case, no full stop.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'einheit'
        ? {
            id: 'OG-TPL-ORTHO-0011-A',
            de: `Maßeinheiten werden klein und ohne Abkürzungspunkt geschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `Unit symbols are written in lower case without a full stop: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0012': {
    kurz: { de: 'Zahlwörter werden zusammengeschrieben.', en: 'Number words are written as one word.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'zahlwort'
        ? {
            id: 'OG-TPL-ORTHO-0012-A',
            de: `Dieses Zahlwort wird zusammengeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This number word is written as one word: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0013': {
    kurz: { de: '„hinter her“ wird als „hinterher“ geschrieben.', en: '“hinter her” is written as “hinterher”.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'partikelkette'
        ? {
            id: 'OG-TPL-ORTHO-0013-A',
            de: `„${m.anchor}“ wird als Adverb zusammengeschrieben und bildet mit dem Verb ein Wort: „${m.expected}“.`,
            en: `“${m.anchor}” is written as one adverb and forms one word with the verb: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0014': {
    kurz: {
      de: 'Mehrteiliger Eigenname: Adjektiv großschreiben.',
      en: 'Multi-part proper name: capitalise the adjective.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'mehrteiliger-eigenname'
        ? m.bedeutung === 'offen'
          ? {
              id: 'OG-TPL-ORTHO-0014-N',
              de: `„${m.anchor}“ kann ein Eigenname sein („${m.expected}“) oder eine Adjektivphrase; die Bedeutung des Satzes entscheidet.`,
              en: `“${m.anchor}” can be a proper name (“${m.expected}”) or an adjective phrase; the meaning of the sentence decides.`,
            }
          : {
              id: 'OG-TPL-ORTHO-0014-A',
              de: `Der mehrteilige Eigenname wird großgeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
              en: `The multi-part proper name is capitalised: “${m.expected}” instead of “${m.anchor}”.`,
            }
        : null,
  },
  'OG-DE-ORTHO-0015': {
    kurz: {
      de: '„Bete“ nach „im“ oder „das“ ist falsch: Bett oder Beet.',
      en: '“Bete” after “im” or “das” is wrong: Bett or Beet.',
    },
    waehle: (m) =>
      m.anchor && m.structure === 'bett-kontext'
        ? {
            id: 'OG-TPL-ORTHO-0015-A',
            de: `„${m.anchor}“ ist falsch: „Bete“ (Gemüse) ist feminin und passt nicht zu diesem Artikel. Gemeint sind „Bett“ oder „Beet“; beide Vorschläge stehen zur Wahl.`,
            en: `“${m.anchor}” is wrong: “Bete” (vegetable) is feminine and does not fit this article. The intended word is “Bett” or “Beet”; both suggestions are offered.`,
          }
        : null,
  },
  // <<< GL-7b
  // >>> GL-R (Recall-Ausbau mit dem Konsistenzlöser): Erklärungen aus Merkmalen, DE und EN.
  'OG-DE-KASUS-0009': {
    kurz: {
      de: 'Die Nominalphrase nach der Präposition hat den falschen Kasus.',
      en: 'The noun phrase after the preposition has the wrong case.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.praeposition && m.structure === 'np-praep-kasus'
        ? {
            id: 'OG-TPL-KASUS-0009-A',
            de: `Die Präposition „${m.praeposition}“ verlangt in „${m.anchor}“ den Kasus ${m.kasus ?? ''}; richtig ist „${m.expected}“.`,
            en: `The preposition “${m.praeposition}” requires the case ${m.kasus ?? ''} in “${m.anchor}”; the correct form is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0006': {
    kurz: {
      de: 'Die Wörter der Nominalphrase stimmen nicht überein.',
      en: 'The words of the noun phrase do not agree.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'np-flexion'
        ? {
            id: 'OG-TPL-KONGRUENZ-0006-A',
            de: `Das Adjektiv vor dem Nomen in „${m.anchor}“ braucht eine Endung; richtig ist „${m.expected}“.`,
            en: `The adjective before the noun in “${m.anchor}” needs an ending; the correct form is “${m.expected}”.`,
          }
        : m.anchor && m.expected && m.structure === 'np-kongruenz'
          ? {
              id: 'OG-TPL-KONGRUENZ-0006-B',
              de: `In „${m.anchor}“ passen Begleiter, Adjektiv und Nomen nicht zu Kasus, Numerus und Genus; zusammen stimmig ist „${m.expected}“.`,
              en: `In “${m.anchor}” the determiner, adjective and noun do not agree in case, number and gender; the consistent form is “${m.expected}”.`,
            }
          : null,
  },
  'OG-DE-KONGRUENZ-0007': {
    kurz: { de: 'Nach dem Zahlwort steht das Nomen im Singular.', en: 'After the numeral the noun is singular.' },
    waehle: (m) =>
      m.anchor && m.expected && m.zahl && m.structure === 'zahl-numerus'
        ? {
            id: 'OG-TPL-KONGRUENZ-0007-A',
            de: `Nach „${m.zahl}“ steht das Nomen im Plural: „${m.expected}“.`,
            en: `After “${m.zahl}” the noun takes the plural: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0010': {
    kurz: {
      de: 'Das reflexive Pronomen steht im Dativ, das Verb verlangt den Akkusativ.',
      en: 'The reflexive pronoun is dative, but the verb takes the accusative.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.verb && m.structure === 'reflexiv-akkusativ'
        ? {
            id: 'OG-TPL-KASUS-0010-A',
            de: `Das Verb „${m.verb}“ verlangt das reflexive Pronomen im Akkusativ; richtig ist „${m.expected}“ statt „${m.anchor}“.`,
            en: `The verb “${m.verb}” takes the reflexive pronoun in the accusative; the correct form is “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  // <<< GL-R
  // >>> RP-K (Fachurteil G27): Registeroption, Befundart Option, nie Fehler; keine Wahrscheinlichkeitswörter.
  'OG-DE-KASUS-0011': {
    kurz: {
      de: 'Genitivpräposition mit Dativ: standardsprachlich Genitiv.',
      en: 'Genitive preposition with dative: standard German uses the genitive.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.conjunction && m.structure === 'praep-genitiv-dativ'
        ? {
            id: 'OG-TPL-KASUS-0011-A',
            de: `Nach „${m.conjunction}“ steht standardsprachlich der Genitiv: „${m.expected}“ statt „${m.anchor}“. Der Dativ ist umgangssprachlich und kein Fehler.`,
            en: `After “${m.conjunction}” standard German uses the genitive: “${m.expected}” instead of “${m.anchor}”. The dative is colloquial and not an error.`,
          }
        : null,
  },
  // <<< RP-K
  // >>> B-G1 (vorbehaltlich C0, G24): Erklärungsvorlagen der Regeln KASUS-0012 bis -0016 und KONGRUENZ-0009; nur angehängt.
  'OG-DE-KASUS-0012': {
    kurz: {
      de: 'Lageverb mit Akkusativ nach Wechselpräposition.',
      en: 'Location verb with accusative after a two-way preposition.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0012-A',
            de: 'Bei Lageverben wie liegen, stehen, sitzen oder wohnen verlangt die Wechselpräposition den Dativ (Ort). Der Akkusativ beschreibt eine Richtung.',
            en: 'With location verbs such as liegen, stehen, sitzen or wohnen the two-way preposition takes the dative (location). The accusative describes a direction.',
          }
        : null,
  },
  'OG-DE-KASUS-0013': {
    kurz: { de: 'Verschmelzung vor Begleiter.', en: 'Contraction before a determiner.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0013-A',
            de: 'Vor einem Possessiv-, Demonstrativ- oder Indefinitbegleiter wird die Verschmelzung nicht gebildet: „zu meiner“ statt „zum meine“, „an diesem“ statt „am diesen“.',
            en: 'Before a possessive, demonstrative or indefinite determiner no contraction is formed: “zu meiner” instead of “zum meine”.',
          }
        : null,
  },
  'OG-DE-KASUS-0014': {
    kurz: {
      de: 'Prädikativ nach sein, werden, bleiben im Nominativ.',
      en: 'Predicative noun phrase after sein, werden, bleiben takes the nominative.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0014-A',
            de: 'Nach sein, werden und bleiben steht das Prädikativ im Nominativ: „ist ein guter Mann“, nicht „ist einen guten Mann“.',
            en: 'After sein, werden and bleiben the predicative noun phrase takes the nominative: “ist ein guter Mann”, not “ist einen guten Mann”.',
          }
        : null,
  },
  'OG-DE-KASUS-0015': {
    kurz: { de: '„es gibt“ verlangt die Akkusativphrase.', en: '“es gibt” takes an accusative noun phrase.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0015-A',
            de: 'Bei „es gibt“ steht die Akkusativphrase: „es gibt einen guten Grund“, nicht „es gibt ein guter Grund“.',
            en: 'With “es gibt” the noun phrase takes the accusative: “es gibt einen guten Grund”, not “es gibt ein guter Grund”.',
          }
        : null,
  },
  'OG-DE-KASUS-0016': {
    kurz: {
      de: 'Reflexivpronomen passt nicht zur Person des Subjekts.',
      en: 'Reflexive pronoun does not match the person of the subject.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0016-A',
            de: 'Das Reflexivpronomen richtet sich nach der Person des Subjekts: „ich freue mich“, „wir treffen uns“.',
            en: 'The reflexive pronoun agrees with the person of the subject: “ich freue mich”, “wir treffen uns”.',
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0009': {
    kurz: { de: 'Zwei Begleiter vor demselben Nomen.', en: 'Two determiners before the same noun.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KONGRUENZ-0009-A',
            de: 'Ein Begleiter genügt: ein Artikel oder ein Possessiv, nicht beides vor demselben Nomen („der Freund“ oder „mein Freund“).',
            en: 'One determiner is enough: an article or a possessive, not both before the same noun (“der Freund” or “mein Freund”).',
          }
        : null,
  },
  'OG-DE-KASUS-0017': {
    kurz: { de: 'gedenken verlangt den Genitiv.', en: 'The verb gedenken takes the genitive.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KASUS-0017-A',
            de: 'Das Verb gedenken verlangt den Genitiv: „wir gedenken der Opfer“, nicht „wir gedenken den Opfern“.',
            en: 'The verb gedenken takes the genitive: “wir gedenken der Opfer”, not “wir gedenken den Opfern”.',
          }
        : null,
  },
  // <<< B-G1
  // >>> B-G1b (vorbehaltlich C0, G24): Erklärungen der angehängten Regeln KONGRUENZ-0010 bis -0017.
  'OG-DE-KONGRUENZ-0010': {
    kurz: {
      de: 'alle, sämtliche oder beide verlangen die schwache Endung.',
      en: 'alle, sämtliche or beide take the weak ending.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0010-A',
            de: `Nach „sämtliche“ oder „beide“ steht das Adjektiv schwach: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “sämtliche” or “beide” the adjective takes the weak ending: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0011': {
    kurz: { de: 'dessen oder deren verlangt ein starkes Adjektiv.', en: 'dessen or deren takes a strong adjective.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0011-A',
            de: `Nach „dessen“ oder „deren“ steht das Adjektiv stark. Vor einem Nomen im Maskulinum oder Neutrum ist „-e“ nicht stark: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “dessen” or “deren” the adjective is strong. Before a masculine or neuter noun “-e” is not strong: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0012': {
    kurz: { de: 'Mischtyp: der Genitiv endet auf -ns.', en: 'Mixed type: the genitive ends in -ns.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0012-A',
            de: `Nach einem Genitivbegleiter lautet der Genitiv „${m.expected}“, nicht „${m.anchor}“.`,
            en: `After a genitive determiner the genitive is “${m.expected}”, not “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0013': {
    kurz: { de: 'Der Dativ Plural verlangt die Endung -n.', en: 'The dative plural takes the ending -n.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0013-A',
            de: `Im Dativ Plural verlangt das Nomen die Endung -n: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The dative plural takes the ending -n: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0014': {
    kurz: {
      de: 'Million und Milliarde: Plural nach einer Zahl, Singular nach ein-.',
      en: 'Million and Milliarde: plural after a number, singular after ein-.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0014-A',
            de: `Die Großzahl steht hier in der richtigen Form „${m.expected}“ statt „${m.anchor}“ (Plural nach einer Zahl über eins, Singular nach ein-).`,
            en: `The large number takes the correct form “${m.expected}” instead of “${m.anchor}” (plural after a number above one, singular after ein-).`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0015': {
    kurz: { de: 'Substantiviertes Adjektiv mit falscher Endung.', en: 'Substantivised adjective with a wrong ending.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0015-A',
            de: `Die Form „${m.expected}“ entspricht dem Begleiter; „${m.anchor}“ ist die falsche Endung.`,
            en: `The form “${m.expected}” matches the determiner; “${m.anchor}” has the wrong ending.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0016': {
    kurz: { de: 'Ländername mit Artikel ohne Artikel.', en: 'Country name with an article used without one.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0016-A',
            de: `Dieser Ländername steht mit Artikel: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This country name takes an article: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0017': {
    kurz: { de: 'Herr vor einem Namen wird zu Herrn.', en: 'Herr before a name becomes Herrn.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0017-A',
            de: `Nach einer Präposition oder einem Artikel im Dativ, Akkusativ oder Genitiv heißt es „${m.expected}“ statt „${m.anchor}“.`,
            en: `After a preposition or an article in the dative, accusative or genitive it is “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0018': {
    kurz: { de: 'Uhrzeit: um ein wird um eins.', en: 'Clock time: um ein becomes um eins.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0018-A',
            de: `Vor Satzzeichen oder am Satzende lautet die Uhrzeitangabe „um eins“, nicht „um ${m.anchor}“. „um ein Uhr“ ist dagegen richtig.`,
            en: `Before punctuation or at the end of a sentence the clock time is “um eins”, not “um ${m.anchor}”. “um ein Uhr” is correct.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0019': {
    kurz: { de: 'Genitiv auf -s bei einem Eigennamen: Option.', en: 'Genitive -s on a proper name: option.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0019-A',
            de: `Die Genitivform „${m.anchor}“ ist zulässig; empfohlen wird „${m.expected}“ ohne -s.`,
            en: `The genitive form “${m.anchor}” is acceptable; “${m.expected}” without -s is recommended.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0020': {
    kurz: { de: 'Plural auf -s in direkter Rede.', en: 'Plural in -s in direct speech.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0020-A',
            de: `In direkter Rede ist „${m.anchor}“ umgangssprachlich; nach der Dativpräposition steht im Dativ Plural „${m.expected}“.`,
            en: `In direct speech “${m.anchor}” is colloquial; after the dative preposition the dative plural is “${m.expected}”.`,
          }
        : null,
  },
  // <<< B-G1b
  // >>> B-G2a (vorbehaltlich C0, G24): Erklärung der angehängten Regel OG-DE-KASUS-0018.
  'OG-DE-KASUS-0018': {
    kurz: {
      de: 'Die Präposition verlangt nach diesem Wort einen anderen Kasus.',
      en: 'The preposition takes another case after this word.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KASUS-0018-A',
            de: `Das Wort „${m.verb ?? m.noun ?? m.adjective ?? ''}“ verlangt mit „${m.conjunction}“ ${m.structure === 'praepobjekt-dat' ? 'den Dativ' : 'den Akkusativ'}${m.expected ? `: „${m.expected}“ statt „${m.anchor}“` : `; „${m.anchor}“ hat einen anderen Kasus`}.`,
            en: `The word “${m.verb ?? m.noun ?? m.adjective ?? ''}” takes ${m.structure === 'praepobjekt-dat' ? 'the dative' : 'the accusative'} with “${m.conjunction}”${m.expected ? `: “${m.expected}” instead of “${m.anchor}”` : `; “${m.anchor}” has another case`}.`,
          }
        : null,
  },
  'OG-DE-KASUS-0019': {
    kurz: {
      de: 'Vor einem adverbialen Superlativ verschmilzt die Präposition mit dem Artikel.',
      en: 'Before an adverbial superlative the preposition contracts with the article.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0019-A',
            de: `Bei dieser Wendung oder diesem adverbialen Superlativ ist die Verschmelzung Pflicht: „${m.expected}“ statt „${m.anchor}“.`,
            en: `With this phrase or adverbial superlative the contraction is required: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0020': {
    kurz: {
      de: 'Die Verschmelzung passt nicht zum folgenden Nomen.',
      en: 'The contraction does not agree with the following noun.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0020-A',
            de: `Die Verschmelzung kongruiert mit dem Nomen: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The contraction must agree with the noun: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0021': {
    kurz: {
      de: 'Umgangssprachliche Verschmelzung; im Erzähltext ist die Vollform üblich.',
      en: 'Colloquial contraction; the full form is usual in narrative text.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0021-A',
            de: `Im Erzähltext ist „${m.expected}“ die übliche Form statt „${m.anchor}“ (Option).`,
            en: `In narrative text “${m.expected}” is the usual form instead of “${m.anchor}” (option).`,
          }
        : null,
  },
  'OG-DE-KASUS-0022': {
    kurz: { de: 'Temporales vor und in verlangen den Dativ.', en: 'Temporal vor and in take the dative.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0022-A',
            de: `Bei Zeitangaben verlangt die Präposition den Dativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `With time expressions the preposition takes the dative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0024': {
    kurz: {
      de: 'Nach drei Jahre verlangt die Dativpräposition den Dativ Plural.',
      en: 'After the dative preposition the number takes the dative plural.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0024-A',
            de: `Nach der Dativpräposition steht der Dativ Plural: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After the dative preposition the dative plural is required: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  // <<< B-G2a
  // >>> GL-5 (vorbehaltlich C0, G24): Hinweise (Befundart hint) und Stilhinweise (Befundart style); keine Wahrscheinlichkeitswörter.
  'OG-DE-HINWEIS-0001': {
    kurz: {
      de: 'Getrennt oder zusammen: die Bedeutung entscheidet.',
      en: 'Separate or together: the meaning decides.',
    },
    waehle: (m) =>
      m.structure === 'bleiben-lassen' && m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-HINWEIS-0001-A',
            de: `„${m.verb} ${m.verb2}“ wird bei übertragener Bedeutung auch zusammen als „${m.expected}“ geschrieben; bei wörtlicher Bedeutung getrennt. Die Bedeutung entscheidet.`,
            en: `“${m.verb} ${m.verb2}” is written together as “${m.expected}” in a figurative meaning; in a literal meaning it is written separately. The meaning decides.`,
          }
        : m.structure === 'zusammen' && m.expected && m.anchor
          ? {
              id: 'OG-TPL-HINWEIS-0001-B',
              de: `„${m.anchor}“ ist die Zusammenschreibung; bei wörtlicher Bedeutung wird „${m.expected}“ getrennt geschrieben. Die Bedeutung entscheidet.`,
              en: `“${m.anchor}” is the form written together; in a literal meaning “${m.expected}” is written separately. The meaning decides.`,
            }
          : null,
  },
  'OG-DE-HINWEIS-0002': {
    kurz: { de: '„recht“ oder „Recht“: die Bedeutung entscheidet.', en: '“recht” or “Recht”: the meaning decides.' },
    waehle: (m) =>
      m.structure === 'recht-gruppe' && m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0002-A',
            de: `Bei „${m.anchor}“ hängt die Groß- oder Kleinschreibung von der Bedeutung der Wortgruppe ab: Das Adjektiv „recht“ bleibt klein, das Substantiv „Recht“ wird groß geschrieben.`,
            en: `In “${m.anchor}” the capitalisation depends on the meaning of the phrase: the adjective “recht” stays lower case, the noun “Recht” is capitalised.`,
          }
        : null,
  },
  'OG-DE-STIL-0001': {
    kurz: { de: 'Stilhinweis: viele würde-Formen.', en: 'Style hint: many würde forms.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0001-A',
            de: `Im Satz stehen mehrere würde-Formen („${m.anchor}“). Eine Häufung macht den Satz schwerer lesbar; eine einfache Verbform wirkt oft direkter.`,
            en: `The sentence contains several würde forms (“${m.anchor}”). Accumulated, they make the sentence harder to read; a plain verb form often reads more directly.`,
          }
        : null,
  },
  'OG-DE-STIL-0003': {
    kurz: { de: 'Stilhinweis: Nominalstil statt Vollverb.', en: 'Style hint: nominal style instead of a full verb.' },
    waehle: (m) =>
      m.anchor && m.expected
        ? {
            id: 'OG-TPL-STIL-0003-A',
            de: `„${m.anchor}“ ist ein Funktionsverbgefüge (Nominalstil). Das Vollverb „${m.expected}“ ist oft knapper.`,
            en: `“${m.anchor}” is a support-verb construction (nominal style). The full verb “${m.expected}” is often more concise.`,
          }
        : null,
  },
  'OG-DE-STIL-0004': {
    kurz: { de: 'Stilhinweis: Füllwörter.', en: 'Style hint: filler words.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0004-A',
            de: `Im Satz stehen mehrere Füllwörter („${m.anchor}“). Sie tragen selten Inhalt; eine Streichung lohnt die Prüfung.`,
            en: `Several filler words stand in the sentence (“${m.anchor}”). They rarely carry content; deleting them is worth a check.`,
          }
        : null,
  },
  'OG-DE-STIL-0005': {
    kurz: { de: 'Stilhinweis: Modalpartikelhäufung.', en: 'Style hint: modal particles.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0005-A',
            de: `Im Satz häufen sich Modalpartikeln („${m.anchor}“). Die Häufung wirkt oft gesprochen oder umgangssprachlich.`,
            en: `Modal particles accumulate in the sentence (“${m.anchor}”). The accumulation often sounds spoken or colloquial.`,
          }
        : null,
  },
  'OG-DE-STIL-0007': {
    kurz: { de: 'Stilhinweis: Elativ.', en: 'Style hint: elative.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0007-A',
            de: `„${m.anchor}“ ist ein Elativ: Die Superlativform steht ohne Vergleich und verstärkt nur die Aussage.`,
            en: `“${m.anchor}” is an elative: the superlative stands without a comparison and only intensifies the statement.`,
          }
        : null,
  },
  'OG-DE-STIL-0008': {
    kurz: { de: 'Stilhinweis: Abbruch des Satzes.', en: 'Style hint: sentence broken off.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0008-A',
            de: `Der Satz bricht ab („${m.anchor}“). Ein bewusster Abbruch ist ein Stilmittel; in sachlichen Texten wirkt er unvollständig.`,
            en: `The sentence breaks off (“${m.anchor}”). A deliberate break is a stylistic device; in factual texts it reads as incomplete.`,
          }
        : null,
  },
  'OG-DE-STIL-0011': {
    kurz: { de: 'Stilhinweis: Parallelismus.', en: 'Style hint: parallelism.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0011-A',
            de: `Drei Teile des Satzes beginnen mit demselben Wort („${m.anchor}“). Dieser gleiche Bau ist ein Stilmittel (Parallelismus).`,
            en: `Three parts of the sentence begin with the same word (“${m.anchor}”). This identical structure is a stylistic device (parallelism).`,
          }
        : null,
  },
  'OG-DE-STIL-0012': {
    kurz: { de: 'Stilhinweis: Chiasmus.', en: 'Style hint: chiasmus.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0012-A',
            de: `„${m.anchor}“ bildet einen Chiasmus: Die Wörter kehren in umgekehrter Folge wieder.`,
            en: `“${m.anchor}” forms a chiasmus: the words return in reversed order.`,
          }
        : null,
  },
  'OG-DE-STIL-0013': {
    kurz: { de: 'Stilhinweis: Alliteration.', en: 'Style hint: alliteration.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0013-A',
            de: `Drei aufeinanderfolgende Wörter beginnen mit demselben Laut („${m.anchor}“, Alliteration). Das Stilmittel ist bewusst oder unbeabsichtigt gesetzt.`,
            en: `Three consecutive words begin with the same sound (“${m.anchor}”, alliteration). The device is either deliberate or unintended.`,
          }
        : null,
  },
  'OG-DE-STIL-0014': {
    kurz: { de: 'Stilhinweis: Hyperbel.', en: 'Style hint: hyperbole.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0014-A',
            de: `„${m.anchor}“ ist eine Hyperbel: eine bewusste Übertreibung.`,
            en: `“${m.anchor}” is a hyperbole: a deliberate exaggeration.`,
          }
        : null,
  },
  'OG-DE-STIL-0015': {
    kurz: { de: 'Stilhinweis: Litotes.', en: 'Style hint: litotes.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0015-A',
            de: `„${m.anchor}“ ist eine Litotes: eine verneinte Untertreibung.`,
            en: `“${m.anchor}” is a litotes: an understatement expressed as a negation.`,
          }
        : null,
  },
  'OG-DE-STIL-0016': {
    kurz: { de: 'Stilhinweis: veralteter Ausdruck.', en: 'Style hint: archaic expression.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0016-A',
            de: `„${m.anchor}“ ist ein veralteter Ausdruck (Archaismus); im heutigen Text wirkt er gehoben.`,
            en: `“${m.anchor}” is an archaic expression; in present-day text it reads as elevated.`,
          }
        : null,
  },
  'OG-DE-STIL-0017': {
    kurz: { de: 'Stilhinweis: Dialektwort.', en: 'Style hint: dialect word.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0017-A',
            de: `„${m.anchor}“ ist ein Dialektwort; im Standardtext wirkt es regional.`,
            en: `“${m.anchor}” is a dialect word; in standard text it reads as regional.`,
          }
        : null,
  },
  'OG-DE-STIL-0018': {
    kurz: { de: 'Stilhinweis: Umgangssprache.', en: 'Style hint: colloquial language.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0018-A',
            de: `„${m.anchor}“ ist umgangssprachlich; im sachlichen Text wirkt er locker.`,
            en: `“${m.anchor}” is colloquial; in factual text it reads as casual.`,
          }
        : null,
  },
  // >>> GL-5 Runde 2 (vorbehaltlich C0, G27): Vorlagen für HINWEIS-0003 bis -0009 und STIL-0019 bis -0025; keine Wahrscheinlichkeitswörter.
  'OG-DE-HINWEIS-0003': {
    kurz: { de: 'Hinweis: Denkverb mit unbelebtem Subjekt.', en: 'Hint: cognitive verb with an inanimate subject.' },
    waehle: (m) =>
      m.anchor && m.subject && m.verb
        ? {
            id: 'OG-TPL-HINWEIS-0003-A',
            de: `„${m.subject}“ bezeichnet etwas Unbelebtes, „${m.verb}“ verlangt ein belebtes Subjekt. Ist die Bildsprache gewollt, bleibt der Satz richtig; sonst bitte prüfen.`,
            en: `“${m.subject}” denotes something inanimate, while “${m.verb}” requires an animate subject. If the figurative use is intended, the sentence stays correct; otherwise please check.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0004': {
    kurz: { de: 'Hinweis: Minimalpaar, Bedeutung prüfen.', en: 'Hint: minimal pair, check the meaning.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'minimalpaar'
        ? {
            id: 'OG-TPL-HINWEIS-0004-A',
            de: `„${m.anchor}“ unterscheidet sich von „${m.expected}“ nur in einem Laut. Der Zusammenhang des Satzes legt „${m.expected}“ nahe; bitte die Bedeutung prüfen.`,
            en: `“${m.anchor}” differs from “${m.expected}” by one sound only. The context of the sentence suggests “${m.expected}”; please check the meaning.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0005': {
    kurz: { de: 'Hinweis: gleich klingendes Wort, Bedeutung prüfen.', en: 'Hint: homophone, check the meaning.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'homophon'
        ? {
            id: 'OG-TPL-HINWEIS-0005-A',
            de: `„${m.anchor}“ klingt wie „${m.expected}“. Der Zusammenhang des Satzes passt eher zu „${m.expected}“; bitte die Schreibung nach der Bedeutung prüfen.`,
            en: `“${m.anchor}” sounds like “${m.expected}”. The context of the sentence fits “${m.expected}” better; please check the spelling against the meaning.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0006': {
    kurz: { de: 'Hinweis: ähnliches Wort, Bedeutung prüfen.', en: 'Hint: similar word, check the meaning.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'paronym'
        ? {
            id: 'OG-TPL-HINWEIS-0006-A',
            de: `„${m.anchor}“ wird leicht mit „${m.expected}“ verwechselt. Im Zusammenhang des Satzes ist „${m.expected}“ üblich; bitte die Bedeutung prüfen.`,
            en: `“${m.anchor}” is easily confused with “${m.expected}”. In the context of the sentence “${m.expected}” is usual; please check the meaning.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0007': {
    kurz: {
      de: 'Hinweis: Komma zwischen gleichrangigen Adjektiven prüfen.',
      en: 'Hint: check the comma between coordinate adjectives.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0007-A',
            de: `Die Adjektive „${m.anchor}“ stehen ohne Komma. Beschreiben sie das Substantiv unabhängig voneinander, gehört ein Komma dazwischen; bitte prüfen.`,
            en: `The adjectives “${m.anchor}” stand without a comma. If they describe the noun independently of each other, a comma belongs between them; please check.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0008': {
    kurz: {
      de: 'Hinweis: Komma vor dem Farbadjektiv prüfen.',
      en: 'Hint: check the comma before the colour adjective.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0008-A',
            de: `Zwischen „${m.anchor}“ steht ein Komma. Das Farbadjektiv bestimmt das Substantiv näher; dann gehört kein Komma dazwischen. Bitte prüfen.`,
            en: `A comma stands in “${m.anchor}”. The colour adjective modifies the noun more closely, so no comma belongs between them. Please check.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0009': {
    kurz: { de: 'Hinweis: Satzbruch nach dem wer-Vordersatz.', en: 'Hint: broken sentence after the wer clause.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0009-A',
            de: `Nach dem Vordersatz „${m.anchor}“ setzt der Satz mit einem Satzglied neu an, das ein Pronomen wieder aufnimmt. Ein Satzbau mit dem Subjekt im Hauptsatz ist meist klarer; bitte prüfen.`,
            en: `After the lead clause “${m.anchor}” the sentence restarts with a constituent that a pronoun takes up again. A structure with the subject in the main clause is usually clearer; please check.`,
          }
        : null,
  },
  'OG-DE-STIL-0019': {
    kurz: { de: 'Stilhinweis: Personifikation.', en: 'Style hint: personification.' },
    waehle: (m) =>
      m.anchor && m.subject && m.verb
        ? {
            id: 'OG-TPL-STIL-0019-A',
            de: `„${m.subject}“ handelt wie eine Person („${m.verb}“). Das ist ein bewusst gesetztes Bild, wenn es gewollt ist; sonst lohnt die Prüfung des Verbs.`,
            en: `“${m.subject}” acts like a person (“${m.verb}”). This is a deliberate image if it is intended; otherwise it is worth checking the verb.`,
          }
        : null,
  },
  'OG-DE-STIL-0020': {
    kurz: { de: 'Stilhinweis: Anglizismus.', en: 'Style hint: anglicism.' },
    waehle: (m) =>
      m.anchor && m.expected
        ? {
            id: 'OG-TPL-STIL-0020-A',
            de: `„${m.anchor}“ ist ein Anglizismus; im Deutschen steht oft „${m.expected}“.`,
            en: `“${m.anchor}” is an anglicism; German often uses “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STIL-0021': {
    kurz: { de: 'Stilhinweis: Häufung von Inversionen.', en: 'Style hint: repeated inversion.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0021-A',
            de: `Im Satz stehen mehrere Inversionen mit vorgezogenem Objekt („${m.anchor}“). Die Häufung wirkt schnell gekünstelt; ein Satzbau mit dem Subjekt vorn lohnt die Prüfung.`,
            en: `The sentence contains several inversions with a fronted object (“${m.anchor}”). The accumulation quickly seems contrived; a structure with the subject first is worth checking.`,
          }
        : null,
  },
  'OG-DE-STIL-0022': {
    kurz: { de: 'Stilhinweis: Satz ohne Verb.', en: 'Style hint: sentence without a verb.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0022-A',
            de: `„${m.anchor}“ hat kein Verb. Als bewusste Verkürzung wirkt das knapp; ein vollständiger Satz ist oft klarer.`,
            en: `“${m.anchor}” has no verb. As a deliberate shortening it reads concisely; a complete sentence is often clearer.`,
          }
        : null,
  },
  'OG-DE-STIL-0023': {
    kurz: { de: 'Stilhinweis: rhetorische Frage.', en: 'Style hint: rhetorical question.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0023-A',
            de: `„${m.anchor}“ ist eine rhetorische Frage: Die Antwort steht schon fest. Als Stilmittel wirkt sie stark; in sachlichen Texten eher eine Aussage.`,
            en: `“${m.anchor}” is a rhetorical question: the answer is already fixed. As a stylistic device it is strong; in factual texts it works better as a statement.`,
          }
        : null,
  },
  'OG-DE-STIL-0024': {
    kurz: { de: 'Stilhinweis: Assonanz.', en: 'Style hint: assonance.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0024-A',
            de: `Im Satz klingen mehrere Wörter mit demselben Vokal gleich („${m.anchor}“). Die Vokalhäufung wirkt klangbetont; in sachlichen Texten fällt sie leicht auf.`,
            en: `Several words in the sentence share the same vowel sound (“${m.anchor}”). The repetition emphasises sound; in factual texts it stands out easily.`,
          }
        : null,
  },
  'OG-DE-STIL-0025': {
    kurz: { de: 'Stilhinweis: Epipher.', en: 'Style hint: epiphora.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0025-A',
            de: `Drei Teile des Satzes enden mit denselben Wörtern („${m.anchor}“). Das Stilmittel betont den Schluss; bei zu vielen Wiederholungen wirkt es monoton.`,
            en: `Three parts of the sentence end with the same words (“${m.anchor}”). The device stresses the ending; with too many repetitions it becomes monotonous.`,
          }
        : null,
  },
  // <<< GL-5
  // >>> J-1 (Gruppe B: Typografie, Zeichen, Wiederholung; Merkmal „structure“ trägt die Befundklasse). Texte ohne Genderformen.
  'OG-DE-ZEICHEN-0013': {
    kurz: { de: 'Doppeltes Leerzeichen.', en: 'Double space.' },
    waehle: (m) =>
      m.structure === 'leerraum'
        ? {
            id: 'OG-TPL-ZEICHEN-0013-A',
            de: 'Zwischen zwei Wörtern stehen zwei Leerzeichen hintereinander; ein Leerzeichen genügt.',
            en: 'Two spaces follow each other between two words; one space is enough.',
          }
        : null,
  },
  'OG-DE-ZEICHEN-0014': {
    kurz: { de: 'Leerzeichen bei Satz- oder Klammerzeichen.', en: 'Space next to punctuation or brackets.' },
    waehle: (m) => {
      if (m.structure === 'klammer-leerraum')
        return {
          id: 'OG-TPL-ZEICHEN-0014-K',
          de: 'Innerhalb der Klammer steht ein Leerzeichen am Rand, das entfällt.',
          en: 'A space stands at the edge inside the bracket and is removed.',
        };
      if (m.structure === 'komma-leerraum')
        return {
          id: 'OG-TPL-ZEICHEN-0014-M',
          de: 'Vor dem Komma steht ein Leerzeichen; das Komma steht unmittelbar am Wort.',
          en: 'A space stands before the comma; the comma follows the word directly.',
        };
      if (m.structure === 'komma-folgeleerraum')
        return {
          id: 'OG-TPL-ZEICHEN-0014-N',
          de: 'Nach dem Komma fehlt ein Leerzeichen vor dem folgenden Wort.',
          en: 'A space is missing after the comma before the next word.',
        };
      if (m.structure === 'punkt-leerraum')
        return {
          id: 'OG-TPL-ZEICHEN-0014-P',
          de: 'Vor dem Punkt steht ein Leerzeichen; ist der Punkt Teil einer Abkürzung oder eines Namens, bleibt es richtig.',
          en: 'A space stands before the full stop; if the full stop belongs to an abbreviation or a name, the space is correct.',
          kurz: { de: 'Hinweis: Leerzeichen vor dem Punkt.', en: 'Note: space before the full stop.' },
        };
      return null;
    },
  },
  'OG-DE-ZEICHEN-0015': {
    kurz: { de: 'Leerzeichen am Satzende.', en: 'Space at the end of a sentence.' },
    waehle: (m) => {
      if (m.structure === 'satzgrenze')
        return {
          id: 'OG-TPL-ZEICHEN-0015-S',
          de: 'Nach dem Satzzeichen fehlt ein Leerzeichen; der nächste Satz beginnt mit einem Großbuchstaben.',
          en: 'A space is missing after the sentence-ending mark; the next sentence starts with a capital letter.',
        };
      if (m.structure === 'satzende-leerraum')
        return {
          id: 'OG-TPL-ZEICHEN-0015-L',
          de: 'Nach dem Satzende stehen mehrere Leerzeichen; ein Leerzeichen genügt.',
          en: 'Several spaces stand after the end of the sentence; one space is enough.',
        };
      if (m.structure === 'ordnungszahl')
        return {
          id: 'OG-TPL-ZEICHEN-0015-O',
          de: 'Eine Ordnungszahl steht ohne Leerzeichen vor dem Wort; die Bedeutung entscheidet, ob es ein Satzende ist.',
          en: 'An ordinal number stands without a space before the word; the meaning decides whether this ends a sentence.',
          kurz: { de: 'Hinweis: Ordnungszahl ohne Leerzeichen.', en: 'Note: ordinal number without space.' },
        };
      return null;
    },
  },
  'OG-DE-ZEICHEN-0016': {
    kurz: { de: 'Doppeltes Satzzeichen.', en: 'Doubled punctuation mark.' },
    waehle: (m) => {
      if (m.structure === 'doppelzeichen')
        return {
          id: 'OG-TPL-ZEICHEN-0016-D',
          de: 'Zwei gleiche Satzzeichen stehen direkt hintereinander; ein Zeichen genügt.',
          en: 'Two identical punctuation marks follow each other directly; one mark is enough.',
        };
      if (m.structure === 'initiale')
        return {
          id: 'OG-TPL-ZEICHEN-0016-I',
          de: 'Nach einem einzelnen Buchstaben stehen zwei Punkte; ist der Buchstabe eine Initiale, bleibt der Abkürzungspunkt richtig.',
          en: 'Two full stops follow a single letter; if the letter is an initial, the abbreviation stop is correct.',
          kurz: { de: 'Hinweis: doppelter Punkt nach Initiale.', en: 'Note: double full stop after an initial.' },
        };
      return null;
    },
  },
  'OG-DE-ZEICHEN-0017': {
    kurz: { de: 'Anführungszeichen ungepaart.', en: 'Quotation mark unpaired.' },
    waehle: (m) => {
      if (m.structure === 'falsches-schliesszeichen-einfach')
        return {
          id: 'OG-TPL-ZEICHEN-0017-G',
          de: 'Die halbe Anführung ist geschlossen, nur mit einem anderen Zeichen: Zum öffnenden ‚ gehört das schließende ‘.',
          en: 'The half quotation is closed, only with a different mark: the opening ‚ goes with the closing ‘.',
          kurz: WRONG_CLOSING_GLYPH,
        };
      if (m.structure === 'falsches-schliesszeichen')
        return {
          id: 'OG-TPL-ZEICHEN-0017-F',
          de: 'Die Anführung ist geschlossen, nur mit einem anderen Zeichen: Zum öffnenden „ gehört das schließende “.',
          en: 'The quotation is closed, only with a different mark: the opening „ goes with the closing “.',
          kurz: WRONG_CLOSING_GLYPH,
        };
      if (m.structure === 'oeffner' || m.structure === 'oeffner-absatz')
        return {
          id: 'OG-TPL-ZEICHEN-0017-O',
          de: 'Das schließende Anführungszeichen fehlt: Das öffnende Anführungszeichen hat im Absatz kein schließendes Gegenstück.',
          en: 'The closing quotation mark is missing: the opening quotation mark has no closing counterpart in the paragraph.',
        };
      if (m.structure === 'schliesser')
        return {
          id: 'OG-TPL-ZEICHEN-0017-S',
          de: 'Das schließende Anführungszeichen hat im Absatz keinen öffnenden Partner.',
          en: 'The closing quotation mark has no opening partner in the paragraph.',
        };
      if (m.structure === 'innen')
        return {
          id: 'OG-TPL-ZEICHEN-0017-I',
          de: 'Ein Anführungszeichen wird geöffnet, obwohl dasselbe Zeichen noch offen ist; das Zitat ist nicht richtig geschachtelt.',
          en: 'A quotation mark is opened while the same mark is still open; the quotation is not nested correctly.',
        };
      if (m.structure === 'absatz-schliesser' || m.structure === 'absatz-fortsetzung')
        return {
          id: 'OG-TPL-ZEICHEN-0017-H',
          de: 'Die wörtliche Rede läuft über den Absatz; die Stelle wird nur als Hinweis gemeldet, weil die Bedeutung entscheidet.',
          en: 'The direct speech runs across the paragraph; this place is reported only as a note, because the meaning decides.',
          kurz: { de: 'Hinweis: Rede über den Absatz.', en: 'Note: speech across paragraphs.' },
        };
      return null;
    },
  },
  'OG-DE-ZEICHEN-0018': {
    kurz: { de: 'Bindestrich mit Leerzeichen.', en: 'Hyphen followed by a space.' },
    waehle: (m) =>
      m.structure === 'bindestrich-leerraum'
        ? {
            id: 'OG-TPL-ZEICHEN-0018-A',
            de: 'Nach dem Bindestrich steht ein Leerzeichen vor dem zweiten Wortteil; die Zusammenschreibung ist zu prüfen, es sei denn, es folgt eine Aufzählung.',
            en: 'A space follows the hyphen before the second part of the word; check the closed spelling, unless an enumeration follows.',
            kurz: { de: 'Hinweis: Bindestrich mit Leerzeichen.', en: 'Note: hyphen with space.' },
          }
        : null,
  },
  'OG-DE-ORTHO-0016': {
    kurz: { de: 'Kompositum getrennt geschrieben.', en: 'Compound written separately.' },
    waehle: (m) =>
      m.structure === 'kompositum-liste'
        ? {
            id: 'OG-TPL-ORTHO-0016-A',
            de: 'Die Wortfolge steht in der Liste der Komposita; die Zusammen- oder Bindestrichschreibung ist zu prüfen.',
            en: 'The word sequence is in the list of compounds; check the closed or hyphenated spelling.',
            kurz: { de: 'Hinweis: Komposita-Schreibung.', en: 'Note: compound spelling.' },
          }
        : null,
  },
  'OG-DE-ORTHO-0017': {
    kurz: { de: 'Doppeltes Wort.', en: 'Doubled word.' },
    waehle: (m) => {
      if (m.structure === 'geschlossene-klasse')
        return {
          id: 'OG-TPL-ORTHO-0017-F',
          de: 'Ein Wort aus einer geschlossenen Wortklasse steht zweimal hintereinander; das zweite Wort entfällt.',
          en: 'A word from a closed word class stands twice in a row; the second word is dropped.',
        };
      if (m.structure === 'inhaltswort')
        return {
          id: 'OG-TPL-ORTHO-0017-I',
          de: 'Zwei gleiche Inhaltswörter stehen hintereinander; ist die Verdopplung gewollt, bleibt sie richtig.',
          en: 'Two identical content words stand in a row; if the doubling is intended, it stays correct.',
          kurz: { de: 'Hinweis: doppeltes Wort.', en: 'Note: doubled word.' },
        };
      // F14-K (version 3): two equal finite forms behind an opener, a likely error without a value (release decision 3).
      if (m.structure === 'doppelte-verbform')
        return {
          id: 'OG-TPL-ORTHO-0017-V',
          de: 'Zwei gleiche Verbformen stehen hintereinander: Fehlt zwischen Nebensatz und Hauptsatz ein Komma, oder ist eine Form zu viel?',
          en: 'Two identical verb forms stand side by side: is the comma between the subordinate clause and the main clause missing, or is one form too many?',
          kurz: { de: 'Doppelte Verbform.', en: 'Doubled verb form.' },
        };
      return null;
    },
  },
  'OG-DE-KONTEXT-0044': {
    kurz: { de: 'Komparativ mit „wie“ statt „als“.', en: 'Comparative with “wie” instead of “als”.' },
    waehle: (m) =>
      m.structure === 'komparativ'
        ? {
            id: 'OG-TPL-KONTEXT-0044-K',
            de: 'Nach einem Komparativ leitet „als“ den Vergleich ein; „wie“ steht nur nach „so“ bei gleichen Größen.',
            en: 'After a comparative, “als” introduces the comparison; “wie” is used only after “so” for equal degrees.',
          }
        : null,
  },
  'OG-DE-STIL-0026': {
    kurz: { de: 'Stilhinweis: wiederholtes Wort.', en: 'Style note: repeated word.' },
    waehle: (m) =>
      m.structure === 'wiederholung'
        ? {
            id: 'OG-TPL-STIL-0026-A',
            de: 'Das Wort kommt im Nahbereich schon einmal vor; ein Synonym kann die Wiederholung vermeiden.',
            en: 'The word already occurs nearby; a synonym can avoid the repetition.',
          }
        : null,
  },
  'OG-DE-STIL-0027': {
    kurz: { de: 'Stilhinweis: gleicher Satzanfang.', en: 'Style note: same sentence beginning.' },
    waehle: (m) =>
      m.structure === 'adverb-zwei-saetze' || m.structure === 'anfang-drei-saetze'
        ? {
            id: 'OG-TPL-STIL-0027-A',
            de: 'Aufeinanderfolgende Sätze beginnen mit demselben Wort; ein anderer Satzanfang wirkt abwechslungsreicher.',
            en: 'Consecutive sentences begin with the same word; a different opening reads more varied.',
          }
        : null,
  },
  // <<< J-1
  // >>> B-G3 (vorbehaltlich C0, G24/G26/G27/G34): Vorlagen der Verbregeln OG-DE-VERB-0008 bis -0024 und der Kongruenz -0021 bis -0024. Texte ohne Genderformen.
  'OG-DE-VERB-0008': {
    kurz: {
      de: 'Die Form ist keine Präteritumform dieses starken Verbs.',
      en: 'The form is not a past form of this strong verb.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0008-A',
            de: `„${m.verb}“ ist keine Präteritumform dieses Verbs; richtig ist „${m.expected}“.`,
            en: `“${m.verb}” is not a past form of this verb; the correct form is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0009': {
    kurz: { de: 'Der Vokalwechsel in der Verbform fehlt.', en: 'The vowel change in the verb form is missing.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0009-A',
            de: `„${m.verb}“ braucht den Vokalwechsel: „${m.expected}“.`,
            en: `“${m.verb}” needs the vowel change: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0010': {
    kurz: {
      de: 'Die Endung -est oder -et fehlt nach dem Dental.',
      en: 'The ending -est or -et is missing after the dental.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0010-A',
            de: `„${m.verb}“ braucht die Endung -est oder -et: „${m.expected}“.`,
            en: `“${m.verb}” needs the ending -est or -et: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0011': {
    kurz: { de: 'Der Imperativ braucht hier ein -e.', en: 'The imperative needs an -e here.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0011-A',
            de: `Der Imperativ lautet „${m.expected}“.`,
            en: `The imperative is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0012': {
    kurz: { de: 'Die Höflichkeitsaufforderung lautet „Seien Sie“.', en: 'The polite imperative is “Seien Sie”.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0012-A',
            de: `Die Aufforderung mit „Sie“ lautet „${m.expected} Sie …“.`,
            en: `The polite imperative with “Sie” is “${m.expected} Sie …”.`,
          }
        : null,
  },
  'OG-DE-VERB-0013': {
    kurz: { de: 'Diese Verbform passt nicht zum Pronomen.', en: 'This verb form does not fit the pronoun.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0013-A',
            de: `„${m.verb}“ passt nicht zu „${m.pronoun || 'diesem Pronomen'}“; richtig ist „${m.expected}“.`,
            en: `“${m.verb}” does not fit “${m.pronoun || 'this pronoun'}”; the correct form is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0014': {
    kurz: { de: 'Die Form des Konjunktivs I ist falsch.', en: 'The subjunctive I form is wrong.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0014-A',
            de: `„${m.verb}“ ist keine Form des Konjunktivs I; passend sind zum Beispiel „${m.expected}“ oder die Präteritumform.`,
            en: `“${m.verb}” is not a subjunctive I form; suitable are for example “${m.expected}” or the past form.`,
          }
        : null,
  },
  'OG-DE-VERB-0060': {
    kurz: {
      de: 'Die Aufforderung an mehrere Personen hat die Form der 2. Person Plural.',
      en: 'The command to several people uses the second person plural form.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? m.pronoun === 'Sie'
          ? {
              id: 'OG-TPL-VERB-0060-B',
              de: `Bei der Anrede mit „Sie“ lautet die Aufforderung „${m.expected} Sie“.`,
              en: `With the polite address “Sie” the command is “${m.expected} Sie”.`,
            }
          : {
              id: 'OG-TPL-VERB-0060-A',
              de: `Bei der Anrede mit „ihr“ lautet die Aufforderung „${m.expected}“.`,
              en: `With the address “ihr” the command is “${m.expected}”.`,
            }
        : null,
  },
  'OG-DE-VERB-0015': {
    kurz: {
      de: 'Nach „würde“ steht das Partizip eines Sein-Verbs; richtig ist „wäre“.',
      en: 'After “würde” stands the participle of a sein verb; “wäre” is correct.',
    },
    waehle: (m) =>
      m && m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-VERB-0015-A',
            de: `„${m.verb} ${m.verb2}“ verlangt „${m.expected} ${m.verb2}“ (Konjunktiv II mit „sein“).`,
            en: `“${m.verb} ${m.verb2}” requires “${m.expected} ${m.verb2}” (subjunctive II with “sein”).`,
          }
        : null,
  },
  'OG-DE-VERB-0016': {
    kurz: {
      de: 'Im Satz mit „nachdem“ braucht das Hilfsverb das Plusquamperfekt.',
      en: 'In a sentence with “nachdem” the auxiliary needs the pluperfect.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0016-A',
            de: `Im Satz mit „nachdem“ steht „${m.expected}“ statt „${m.verb}“, weil das Geschehen vorzeitig ist.`,
            en: `In a sentence with “nachdem” “${m.expected}” is needed instead of “${m.verb}”, because the event is earlier.`,
          }
        : null,
  },
  'OG-DE-VERB-0017': {
    kurz: { de: 'Nach der Futurform steht der Infinitiv.', en: 'After the future form the infinitive is required.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0017-A',
            de: `Nach „${m.verb}“ steht der Infinitiv „${m.expected}“.`,
            en: `After “${m.verb}” the infinitive “${m.expected}” is required.`,
          }
        : null,
  },
  'OG-DE-VERB-0018': {
    kurz: { de: 'Das Perfekt-Passiv verlangt „worden“.', en: 'The perfect passive requires “worden”.' },
    waehle: (m) =>
      m && m.verb
        ? {
            id: 'OG-TPL-VERB-0018-A',
            de: `Das Perfekt-Passiv verlangt „${m.verb} worden“.`,
            en: `The perfect passive requires “${m.verb} worden”.`,
          }
        : null,
  },
  'OG-DE-VERB-0019': {
    kurz: {
      de: 'Nach dem Modalverb steht der Infinitiv ohne „zu“.',
      en: 'After the modal verb the infinitive stands without “zu”.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0019-A',
            de: `Nach dem Modalverb „${m.verb}“ steht „${m.expected}“ ohne „zu“.`,
            en: `After the modal verb “${m.verb}” “${m.expected}” stands without “zu”.`,
          }
        : null,
  },
  'OG-DE-VERB-0020': {
    kurz: { de: 'Nach „um“ steht „zu“ vor dem Infinitiv.', en: 'After “um” the infinitive needs “zu”.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-VERB-0020-A',
            de: `Nach „um“ steht „zu“ vor dem Infinitiv: „${m.expected}“.`,
            en: `After “um” “zu” stands before the infinitive: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0021': {
    kurz: {
      de: 'Das Präfix des trennbaren Verbs steht am Satzende.',
      en: 'The prefix of the separable verb stands at the end of the clause.',
    },
    waehle: (m) =>
      m && m.verb && m.particle
        ? {
            id: 'OG-TPL-VERB-0021-A',
            de: `In der Verbzweitstellung wird „${m.particle}“ vom Verb getrennt: „${m.expected}“.`,
            en: `In verb-second position “${m.particle}” is separated from the verb: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0022': {
    kurz: { de: 'Das untrennbare Präfix gehört zum Verb.', en: 'The inseparable prefix belongs to the verb.' },
    waehle: (m) =>
      m && m.verb && m.particle && m.expected
        ? {
            id: 'OG-TPL-VERB-0022-A',
            de: `„${m.particle}“ gehört mit „${m.verb}“ zusammen: „${m.expected}“.`,
            en: `“${m.particle}” belongs together with “${m.verb}”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0023': {
    kurz: { de: 'Das Hilfs- oder Modalverb steht doppelt.', en: 'The auxiliary or modal verb appears twice.' },
    waehle: (m) =>
      m && m.verb
        ? {
            id: 'OG-TPL-VERB-0023-A',
            de: `„${m.verb}“ steht zweimal hintereinander; ein Wort entfällt.`,
            en: `“${m.verb}” appears twice in a row; one word is omitted.`,
          }
        : null,
  },
  'OG-DE-VERB-0024': {
    kurz: {
      de: 'Der Ersatzinfinitiv verlangt den Infinitiv des Modalverbs.',
      en: 'The replacement infinitive requires the infinitive of the modal verb.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-VERB-0024-A',
            de: `Im Ersatzinfinitiv steht „${m.expected}“ statt des Partizips.`,
            en: `In the replacement infinitive “${m.expected}” stands instead of the participle.`,
          }
        : null,
  },
  'OG-DE-KASUS-0025': {
    kurz: {
      de: 'Das Personalpronomen steht nach der Präposition im Nominativ.',
      en: 'The personal pronoun after the preposition is in the nominative.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0025-A',
            de: `Nach der Präposition steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `After the preposition “${m.expected}” stands instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0060': {
    kurz: {
      de: 'Subjekt und Verb stimmen in Person und Zahl nicht überein.',
      en: 'Subject and verb do not agree in person and number.',
    },
    waehle: (m) =>
      m && m.verb && m.subject
        ? {
            id: 'OG-TPL-KONGRUENZ-0060-A',
            de: `Das Verb „${m.verb}“ passt in Person und Zahl nicht zum Subjekt „${m.subject}“.`,
            en: `The verb “${m.verb}” does not agree in person and number with the subject “${m.subject}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0040': {
    kurz: {
      de: 'Nach dem Hilfsverb steht das Partizip II, nicht die finite Form.',
      en: 'After the auxiliary the past participle is required, not the finite form.',
    },
    waehle: (m) =>
      m && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-VERB-0040-A',
            de: `Nach dem Hilfsverb steht „${m.expected}“ statt „${m.verb2}“.`,
            en: `After the auxiliary “${m.expected}” is required instead of “${m.verb2}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0025': {
    kurz: {
      de: 'Das Partizip II des starken Verbs lautet anders.',
      en: 'The past participle of the strong verb is different.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0025-A',
            de: `Das Partizip II lautet „${m.expected}“ statt „${m.verb}“.`,
            en: `The past participle is “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0026': {
    kurz: {
      de: 'Das Relativpronomen passt im Genus nicht zum Bezugswort.',
      en: 'The relative pronoun does not match the gender of its antecedent.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0026-A',
            de: `Das Relativpronomen passt zu „${m.noun || 'dem Bezugswort'}“: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The relative pronoun matches “${m.noun || 'the antecedent'}”: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0027': {
    kurz: { de: 'Der prädikative Komparativ hat kein -e.', en: 'The predicative comparative takes no -e.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0027-A',
            de: `Prädikativ steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `Predicatively the form is “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0021': {
    kurz: {
      de: '„man“ verlangt die 3. Person Singular des Verbs.',
      en: '“man” requires the third person singular of the verb.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0021-A',
            de: `Bei „man“ steht das Verb in der 3. Person Singular: „${m.expected}“ statt „${m.verb}“.`,
            en: `With “man” the verb is in the third person singular: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0022': {
    kurz: {
      de: 'Das Verb nach „es“ passt nicht zum Plural-Subjekt.',
      en: 'The verb after “es” does not match the plural subject.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0022-A',
            de: `Das Verb passt zum Plural: „${m.expected}“ statt „${m.verb}“ (Subjekt „${m.noun || 'Plural'}“).`,
            en: `The verb matches the plural: “${m.expected}” instead of “${m.verb}” (subject “${m.noun || 'plural'}”).`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0023': {
    kurz: {
      de: 'Der Subjektsatz verlangt das Verb in der 3. Person Singular.',
      en: 'The subject clause requires the verb in the third person singular.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0023-A',
            de: `Der Subjektsatz verlangt „${m.expected}“ statt „${m.verb}“.`,
            en: `The subject clause requires “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0024': {
    kurz: {
      de: 'Das Verb im Relativsatz passt nicht zum Bezugsnomen.',
      en: 'The verb in the relative clause does not match the antecedent.',
    },
    waehle: (m) =>
      m && m.noun && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0024-A',
            de: `Im Relativsatz zu „${m.noun}“ steht das Verb „${m.expected}“.`,
            en: `In the relative clause to “${m.noun}” the verb is “${m.expected}”.`,
          }
        : null,
  },
  // <<< B-G3
  // >>> B-E1 BEGIN (generiert, nicht von Hand ändern)
  // B-E1 (Katalog Teil E): Erklärungsvorlagen der angehängten Regeln.
  'OG-DE-KOMMA-0013': {
    kurz: { de: 'Komma steht innerhalb des Anführungszeichens.', en: 'Comma stands inside the quotation mark.' },
    waehle: (m) =>
      m.anchor && m.verb
        ? {
            id: 'OG-TPL-KOMMA-0013-A',
            de: `Das Komma steht innerhalb der Anführung, obwohl danach der Begleitsatz mit „${m.verb}“ folgt; es gehört hinter das schließende Anführungszeichen.`,
            en: `The comma is placed inside the quotation, although the carrier clause with “${m.verb}” follows; it belongs after the closing quotation mark.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0014': {
    kurz: { de: 'Begleitsatz nach der Rede beginnt klein.', en: 'Carrier clause after the speech starts lowercase.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0014-A',
            de: `Der Begleitsatz mit „${m.anchor}“ beginnt nach dem Komma klein; das Redeverb wird kleingeschrieben.`,
            en: `The carrier clause with “${m.anchor}” starts lowercase after the comma.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0015': {
    kurz: { de: 'Komma innerhalb einer Fügung.', en: 'Comma inside a conjunction.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0015-A',
            de: `Die Fügung „${m.anchor}“ wird nicht durch ein Komma getrennt; das Komma gehört vor die ganze Fügung oder entfällt.`,
            en: `The conjunction “${m.anchor}” is not split by a comma.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0016': {
    kurz: { de: 'Komma nach der Subjunktion.', en: 'Comma after the subordinating conjunction.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0016-A',
            de: `Nach der Subjunktion „${m.anchor}“ steht kein Komma; der Nebensatz beginnt direkt mit dem Subjekt.`,
            en: `No comma stands after the subordinating conjunction “${m.anchor}”; the subordinate clause starts directly with the subject.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0017': {
    kurz: {
      de: 'Semikolon statt Komma vor dem Nebensatz.',
      en: 'Semicolon instead of comma before the subordinate clause.',
    },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0017-A',
            de: `Die Subjunktion „${m.conjunction}“ leitet einen Nebensatz ein; davor steht ein Komma, kein Semikolon.`,
            en: `The conjunction “${m.conjunction}” introduces a subordinate clause; a comma stands before it, not a semicolon.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0018': {
    kurz: { de: 'Komma beim Vergleich mit als oder wie.', en: 'Comma in a comparison with als or wie.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0018-A',
            de: `Vor „${m.conjunction}“ steht ein Komma, wenn ein Teilsatz mit finitem Verb folgt; ohne Teilsatz steht kein Komma.`,
            en: `A comma stands before “${m.conjunction}” when a clause with a finite verb follows; without a clause no comma stands there.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0019': {
    kurz: { de: 'Komma vor dem indirekten Fragesatz fehlt.', en: 'Comma before the indirect question is missing.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0019-A',
            de: `Vor dem indirekten Fragesatz mit „${m.conjunction}“ fehlt ein Komma.`,
            en: `A comma is missing before the indirect question introduced by “${m.conjunction}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0020': {
    kurz: { de: 'Komma vor „und“ zwischen Nebensätzen.', en: 'Comma before “und” between subordinate clauses.' },
    waehle: (m) =>
      m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0020-A',
            de: `Zwischen den beiden Nebensätzen steht vor „und“ oder „oder“ kein Komma; der zweite Nebensatz beginnt mit „${m.conjunction}“.`,
            en: `No comma stands before “und” or “oder” between the two subordinate clauses; the second one begins with “${m.conjunction}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0021': {
    kurz: { de: 'Komma vor der zu-Infinitivgruppe fehlt.', en: 'Comma before the zu-infinitive group is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0021-A',
            de: `Die Infinitivgruppe mit „zu“ kann von „${m.anchor}“ abhängen; ob davor ein Komma steht, entscheidet die Bedeutung.`,
            en: `The infinitive group with “zu” may depend on “${m.anchor}”; whether a comma stands before it depends on the meaning.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0022': {
    kurz: { de: 'Komma bei kohärentem Verb.', en: 'Comma after a coherent verb.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0022-A',
            de: `Bei „${m.anchor}“ mit „zu“ steht kein Komma; die Verbgruppe ist kohärent.`,
            en: `No comma stands before “zu” after “${m.anchor}”; the verb group is coherent.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0023': {
    kurz: { de: 'Komma zwischen Adjektiv und Nomen.', en: 'Comma between adjective and noun.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0023-A',
            de: `Zwischen „${m.anchor}“ und dem folgenden Nomen steht kein Komma; das Adjektiv gehört zum Nomen.`,
            en: `No comma stands between “${m.anchor}” and the following noun; the adjective belongs to the noun.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0024': {
    kurz: { de: 'Komma nach dem satzeinleitenden Adverb.', en: 'Comma after the sentence-initial adverb.' },
    waehle: (m) =>
      m.anchor && m.verb
        ? {
            id: 'OG-TPL-KOMMA-0024-A',
            de: `Nach dem Satzanfang „${m.anchor}“ gehört kein Komma vor das finite Verb „${m.verb}“.`,
            en: `No comma stands after the sentence-initial “${m.anchor}” before the finite verb “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0025': {
    kurz: { de: 'Komma vor „usw.“ oder „etc.“.', en: 'Comma before “usw.” or “etc.”.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0025-A',
            de: `Vor „${m.anchor}“ am Reihenende steht kein Komma.`,
            en: `No comma stands before “${m.anchor}” at the end of a series.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0026': {
    kurz: { de: 'Komma nach der Interjektion fehlt.', en: 'Comma after the interjection is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0026-A',
            de: `Nach „${m.anchor}“ am Satzanfang fehlt ein Komma, weil ein Satz folgt.`,
            en: `A comma is missing after “${m.anchor}” at the start of the sentence, because a clause follows.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0019': {
    kurz: { de: 'Punkt vor dem Begleitsatz der Rede.', en: 'Period before the carrier clause of the speech.' },
    waehle: (m) =>
      m.anchor && m.verb && m.expected === '?'
        ? {
            id: 'OG-TPL-ZEICHEN-0019-F',
            de: `Die wörtliche Rede ist eine Frage; vor dem Begleitsatz mit „${m.verb}“ steht innerhalb der Anführung ein Punkt. Es muss das Fragezeichen stehen.`,
            en: `The quoted speech is a question; a period stands inside the quotation before the carrier clause with “${m.verb}”. A question mark belongs there.`,
          }
        : m.anchor && m.verb
          ? {
              id: 'OG-TPL-ZEICHEN-0019-A',
              de: `Vor dem Begleitsatz mit „${m.verb}“ steht innerhalb der Anführung ein Punkt; er entfällt, das Komma bleibt.`,
              en: `A period stands inside the quotation before the carrier clause with “${m.verb}”; it is dropped and the comma remains.`,
            }
          : null,
  },
  'OG-DE-ZEICHEN-0020': {
    kurz: { de: 'Doppeltes Satzzeichen nach der Anführung.', en: 'Doubled mark after the quotation.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0020-A',
            de: `Nach dem schließenden Anführungszeichen steht ein zweites Satzzeichen; das Schlusszeichen steht bereits innerhalb der Anführung.`,
            en: `A second mark follows the closing quotation mark; the final mark already stands inside the quotation.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0021': {
    kurz: {
      de: 'Fragezeichen nach einer Aussage mit indirektem Fragesatz.',
      en: 'Question mark after a statement with an indirect question.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0021-A',
            de: `Der Satz ist eine Aussage mit eingebettetem Fragesatz („${m.anchor} …“); am Ende steht ein Punkt, kein Fragezeichen.`,
            en: `The sentence is a statement with an embedded question (“${m.anchor} …”); it ends with a period, not a question mark.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0022': {
    kurz: { de: 'Unzulässige Satzzeichenfolge.', en: 'Impermissible sequence of punctuation marks.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0022-A',
            de: `Die Satzzeichenfolge „${m.anchor}“ ist unzulässig; eines der beiden Zeichen entfällt.`,
            en: `The punctuation sequence “${m.anchor}” is not permitted; one of the two marks is dropped.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0023': {
    kurz: { de: 'Leerzeichen innerhalb der Anführung.', en: 'Space inside the quotation.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0023-A',
            de: `Innerhalb der Anführungszeichen steht ein Leerzeichen; es entfällt.`,
            en: `A space stands inside the quotation marks; it is dropped.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0024': {
    kurz: { de: 'Auslassung mit mehr als drei Punkten.', en: 'Ellipsis with more than three dots.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0024-A',
            de: `Die Folge „${m.anchor}“ ist keine zulässige Auslassung; es steht genau ein Auslassungszeichen „…“.`,
            en: `The sequence “${m.anchor}” is not an admissible ellipsis; exactly one ellipsis mark “…” stands there.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0025': {
    kurz: { de: 'Satzzeichen am Absatzanfang.', en: 'Punctuation at the start of a paragraph.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0025-A',
            de: `Das Satzzeichen „${m.anchor}“ steht am Absatzanfang; ob es zur vorigen Zeile gehört, entscheidet der Textzusammenhang.`,
            en: `The punctuation mark “${m.anchor}” stands at the start of a paragraph; whether it belongs to the previous line depends on the context.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0026': {
    kurz: { de: 'Apostroph beim Genitiv eines Gattungsnamens.', en: 'Apostrophe in the genitive of a common noun.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0026-A',
            de: `Beim Genitiv-s des Gattungsnamens steht kein Apostroph: „${m.anchor}“ wird ohne Apostroph geschrieben.`,
            en: `The genitive -s of a common noun takes no apostrophe: “${m.anchor}” is written without one.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0027': {
    kurz: {
      de: 'Genitiv von Namen auf s, ß, x, z ohne Apostroph.',
      en: 'Genitive of names ending in s, ß, x, z without apostrophe.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0027-A',
            de: `Beim Genitiv des Namens „${m.anchor}“ steht der Apostroph nach dem Namen; ein zusätzliches s entfällt.`,
            en: `The genitive of the name “${m.anchor}” takes the apostrophe after the name; the extra s is dropped.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0028': {
    kurz: { de: 'Apostroph bei Verschmelzung.', en: 'Apostrophe in a contraction.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0028-A',
            de: `„${m.anchor}“ ist eine Verschmelzung aus Präposition und Artikel; sie wird ohne Apostroph geschrieben.`,
            en: `“${m.anchor}” is a contraction of preposition and article; it is written without an apostrophe.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0029': {
    kurz: { de: 'Apostroph beim Plural-s.', en: 'Apostrophe in the plural -s.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0029-A',
            de: `Beim Plural-s bei „${m.anchor}“ ist ein Apostroph meist nicht nötig; die Schreibung hängt vom Wort ab.`,
            en: `The plural -s in “${m.anchor}” usually takes no apostrophe; the spelling depends on the word.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0030': {
    kurz: {
      de: 'Typografische Vereinheitlichung (optional): Anführungszeichen.',
      en: 'Typographic unification (optional): quotation marks.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0030-A',
            de: `Typografische Vereinheitlichung (optional): Das gerade Anführungszeichen ist zulässig; die deutschen Zeichen „…“ sind üblich.`,
            en: `Typographic unification (optional): The straight quotation mark is acceptable; the German marks „…“ are usual.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0031': {
    kurz: {
      de: 'Typografische Vereinheitlichung (optional): Auslassungszeichen.',
      en: 'Typographic unification (optional): ellipsis character.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0031-A',
            de: `Typografische Vereinheitlichung (optional): Drei Punkte sind zulässig; das Zeichen „…“ ist die Empfehlung.`,
            en: `Typographic unification (optional): Three dots are acceptable; the single character “…” is recommended.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0032': {
    kurz: { de: 'Geviertstrich statt Halbgeviertstrich.', en: 'Em dash instead of en dash.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0032-A',
            de: `Für den Gedankenstrich im deutschen Text wird der Halbgeviertstrich „–“ empfohlen.`,
            en: `For the dash in German text the en dash “–” is recommended.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0033': {
    kurz: { de: 'Bindestrich statt Streckenstrich.', en: 'Hyphen instead of en dash.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0033-A',
            de: `Für Zahlenbereiche wird der Streckenstrich „–“ ohne Leerzeichen empfohlen.`,
            en: `For number ranges the en dash “–” without spaces is recommended.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0034': {
    kurz: {
      de: 'Typografische Vereinheitlichung (optional): Apostroph.',
      en: 'Typographic unification (optional): apostrophe.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0034-A',
            de: `Typografische Vereinheitlichung (optional): Der gerade Apostroph ist zulässig; typografisch wird der Apostroph „’“ empfohlen.`,
            en: `Typographic unification (optional): The straight apostrophe is acceptable; typographically the apostrophe “’” is recommended.`,
          }
        : null,
  },
  'OG-DE-STIL-0028': {
    kurz: { de: 'Gehäufte Satzzeichen.', en: 'Repeated punctuation marks.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-STIL-0028-A',
            de: `Die Zeichenfolge „${m.anchor}“ wirkt überladen; ein Zeichen genügt.`,
            en: `The sequence “${m.anchor}” looks overloaded; a single mark is enough.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0011': {
    kurz: { de: 'Komma vor einem neuen Satz nach der Rede.', en: 'Comma before a new sentence after the speech.' },
    waehle: (m) => {
      if (!m.anchor) return null;
      // F13: the quotation ends without an end mark and a sentence of its own begins behind it (structure no-mark-before-sentence).
      if (m.structure === 'no-mark-before-sentence')
        return {
          id: 'OG-TPL-HINWEIS-0011-B',
          de: `Nach der Anführung fehlt ein Schlusszeichen; danach beginnt ein neuer Satz mit „${m.anchor}“. Ob ein Punkt (oder ein Ausrufe- oder Fragezeichen) in die Anführung gehört oder ein Komma mit Kleinschreibung, entscheidet die Bedeutung.`,
          en: `The quotation has no end mark; after it a new sentence begins with “${m.anchor}”. Whether a period (or an exclamation or question mark) belongs inside the quotation or a comma with a lower-case word depends on the meaning.`,
          kurz: {
            de: 'Schlusszeichen nach der Rede fehlt vor einem neuen Satz.',
            en: 'End mark of the speech missing before a new sentence.',
          },
        };
      return {
        id: 'OG-TPL-HINWEIS-0011-A',
        de: `Nach der Anführung steht ein Komma, danach beginnt ein neuer Satz mit „${m.anchor}“. Ob Punkt oder Komma richtig ist, entscheidet die Bedeutung.`,
        en: `After the quotation a comma stands, then a new sentence begins with “${m.anchor}”. Whether a period or a comma is right depends on the meaning.`,
      };
    },
  },
  'OG-DE-HINWEIS-0012': {
    kurz: { de: 'Schlusspunkt im Wortzitat.', en: 'Period inside a quoted word.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0012-A',
            de: `Der Punkt steht innerhalb des Wortzitats. Ob der Punkt zum Zitat oder zum Satz gehört, entscheidet die Bedeutung.`,
            en: `The period stands inside the quoted word. Whether the period belongs to the quotation or the sentence depends on the meaning.`,
          }
        : null,
  },
  // >>> B-E1 END
  // >>> B-E2 BEGIN (Katalog Teil E, Runde 2)
  'OG-DE-HINWEIS-0013': {
    kurz: {
      de: 'Fragezeichen nach indirekter Frage in der Rede.',
      en: 'Question mark after an indirect question in speech.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0013-A',
            de: `In der direkten Rede steht nach einer indirekten Frage ein Fragezeichen. Ob die Äußerung eine Frage ist, entscheidet die Bedeutung.`,
            en: `In direct speech a question mark follows an indirect question. Whether the utterance is a question depends on the meaning.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0014': {
    kurz: { de: 'Frage- oder Ausrufezeichen im Zitat.', en: 'Question or exclamation mark inside the quotation.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0014-A',
            de: `Das Frage- oder Ausrufezeichen steht vor der schließenden Anführung. Ob es zum Zitat oder zum Rahmensatz gehört, entscheidet die Bedeutung.`,
            en: `The question or exclamation mark stands before the closing quotation mark. Whether it belongs to the quotation or to the frame sentence depends on the meaning.`,
          }
        : null,
  },
  'OG-DE-HINWEIS-0015': {
    kurz: { de: 'Komma nach der Bekräftigung fehlt.', en: 'Comma after the affirmation is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-HINWEIS-0015-A',
            de: `Nach der vorangestellten Bekräftigung „${m.anchor}“ folgt ein Satz. Ein Komma trennt ihn ab, wenn die Bekräftigung als eigener Teil gemeint ist.`,
            en: `After the leading affirmation “${m.anchor}” a sentence follows. A comma separates them if the affirmation is meant as a separate part.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0035': {
    kurz: { de: 'Doppelpunkt vor der direkten Rede fehlt.', en: 'Colon before the direct speech is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0035-A',
            de: `Nach dem Begleitsatz „${m.anchor}“ kündigt ein Doppelpunkt die direkte Rede an.`,
            en: `After the accompanying clause “${m.anchor}” a colon introduces the direct speech.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0036': {
    kurz: { de: 'Komma steht vor der Klammer.', en: 'Comma stands before the bracket.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0036-A',
            de: `Das Komma des Satzes steht vor der Klammer, die Fortsetzung folgt nach der Klammer. Das Komma gehört hinter die schließende Klammer.`,
            en: `The comma of the sentence stands before the bracket, the continuation follows after the bracket. The comma belongs after the closing bracket.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0037': {
    kurz: { de: 'Ordinalzahl ohne Punkt.', en: 'Ordinal number without period.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0037-A',
            de: `Eine Ordinalzahl in Ziffern vor einem Monatsnamen steht mit Punkt, etwa „${m.anchor}. Mai“ bei einer Datumsangabe.`,
            en: `An ordinal number in digits before a month name takes a period, for example “${m.anchor}. May” in a date.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0027': {
    kurz: { de: 'Komma zwischen den Verben fehlt.', en: 'Comma between the verbs is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0027-A',
            de: 'In einer Verbreihung werden gleichrangige Verben durch Komma getrennt, bevor „und“ oder „oder“ folgt.',
            en: 'In a series of verbs, equal verbs are separated by commas before “und” or “oder”.',
          }
        : null,
  },
  'OG-DE-KOMMA-0028': {
    kurz: { de: 'Komma zwischen den Hauptsätzen fehlt.', en: 'Comma between the main clauses is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0028-A',
            de: 'Zwei Hauptsätze ohne Konjunktion werden durch Komma, Semikolon oder Punkt getrennt.',
            en: 'Two main clauses without a conjunction are separated by a comma, semicolon or period.',
          }
        : null,
  },
  'OG-DE-KOMMA-0029': {
    kurz: {
      de: 'Komma vor „und“ nach dem Nebensatz fehlt.',
      en: 'Comma before “und” after the subordinate clause is missing.',
    },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0029-A',
            de: 'Nach dem Nebensatz setzt die Hauptsatzfortsetzung mit „und“ oder „oder“ ein Komma davor voraus.',
            en: 'After the subordinate clause, a main-clause continuation with “und” or “oder” requires a comma before it.',
          }
        : null,
  },
  'OG-DE-KOMMA-0030': {
    kurz: { de: 'Komma vor der Infinitivgruppe fehlt.', en: 'Comma before the infinitive group is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0030-A',
            de: 'Eine Infinitivgruppe mit um, ohne, statt, anstatt oder außer und zu wird durch Komma abgetrennt.',
            en: 'An infinitive group with um, ohne, statt, anstatt or außer and zu is set off by a comma.',
          }
        : null,
  },
  'OG-DE-KOMMA-0031': {
    kurz: { de: 'Komma nach dem Verweiswort fehlt.', en: 'Comma after the referring word is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0031-A',
            de: 'Auf ein Verweiswort im Hauptsatz bezogene zu-Infinitivgruppen werden durch Komma abgetrennt.',
            en: 'A zu-infinitive group related to a referring word in the main clause is set off by a comma.',
          }
        : null,
  },
  'OG-DE-KOMMA-0032': {
    kurz: { de: 'Komma vor dem Einleiter fehlt.', en: 'Comma before the introducer is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0032-A',
            de: 'Der erläuternde Einleiter (etwa d. h. oder z. B.) steht nach einem Komma.',
            en: 'The explanatory introducer (for example d. h. or z. B.) follows a comma.',
          }
        : null,
  },
  'OG-DE-KOMMA-0033': {
    kurz: { de: 'Komma nach dem Namen fehlt.', en: 'Comma after the name is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0033-A',
            de: 'Ein nachgestellter Titel oder eine Funktion nach dem Namen wird durch Komma abgetrennt.',
            en: 'A title or function placed after the name is set off by a comma.',
          }
        : null,
  },
  'OG-DE-KOMMA-0034': {
    kurz: { de: 'Komma vor dem zweiten Teil fehlt.', en: 'Comma before the second part is missing.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0034-A',
            de: 'Mehrteilige Konjunktionen verlangen das Komma vor dem zweiten Teil.',
            en: 'Multi-part conjunctions require a comma before the second part.',
          }
        : null,
  },
  'OG-DE-KOMMA-0035': {
    kurz: { de: 'Komma nach der Grußformel.', en: 'Comma after the closing phrase.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0035-A',
            de: 'Nach der Grußformel am Briefende steht kein Komma.',
            en: 'No comma follows the closing phrase at the end of a letter.',
          }
        : null,
  },
  'OG-DE-KOMMA-0036': {
    kurz: { de: 'Briefanrede ohne Komma.', en: 'Salutation without comma.' },
    waehle: (m) =>
      m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0036-A',
            de: 'Die Briefanrede wird am Zeilenende durch Komma oder Ausrufezeichen abgeschlossen.',
            en: 'The salutation is closed at the end of the line by a comma or exclamation mark.',
          }
        : null,
  },
  // >>> B-E2 END
  // >>> B-D1 BEGIN (Katalog Teil D, Groß- und Kleinschreibung, Kernregeln): angehängte Regeln, Reihenfolge wie RULES (append-only).
  'OG-DE-ORTHO-0018': {
    kurz: { de: 'Tageszeit nach Zeitadverb groß.', en: 'Time of day after a time adverb is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0018-A',
            de: `Ein Tageszeit-Nomen nach „heute“, „gestern“ oder „morgen“ wird großgeschrieben: „${m.expected}“.`,
            en: `A time-of-day noun after “heute”, “gestern” or “morgen” is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0019': {
    kurz: { de: 'Tageszeit als Nomen groß.', en: 'Time of day as a noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0019-A',
            de: `Das Nomen „Morgen“ oder das Tageszeitwort wird nach diesem Vorwort großgeschrieben: „${m.expected}“.`,
            en: `The noun “Morgen” or the time-of-day word is capitalised after this word: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0020': {
    kurz: { de: 'Adverb auf -s klein.', en: 'Adverb ending in -s is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0020-A',
            de: `Das Adverb auf -s wird mitten im Satz kleingeschrieben: „${m.expected}“. Großgeschrieben bleibt es nur als Genitiv mit Artikel.`,
            en: `The adverb ending in -s is written in lower case in the middle of a sentence: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0021': {
    kurz: { de: 'Präposition klein.', en: 'Preposition is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0021-A',
            de: `Die Präposition „${m.expected}“ wird kleingeschrieben, wenn sie mit einem Genitiv oder Dativ steht.`,
            en: `The preposition “${m.expected}” is written in lower case when it takes a genitive or dative.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0022': {
    kurz: { de: 'ein paar klein.', en: 'ein paar is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0022-A',
            de: `Vor einer Zeitangabe bedeutet „ein paar“ „einige“ und wird klein geschrieben: „${m.expected}“.`,
            en: `Before a time expression “ein paar” means “some” and is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0023': {
    kurz: { de: 'Nomen mit getrenntem Verb groß.', en: 'Noun with separate verb is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0023-A',
            de: `Das Nomen „${m.expected}“ wird in Verbindung mit dem getrennten Verb großgeschrieben.`,
            en: `The noun “${m.expected}” is capitalised in combination with the separate verb.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0024': {
    kurz: { de: 'Prädikativ klein.', en: 'Predicative word is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0024-A',
            de: `Nach „sein“, „werden“ oder „bleiben“ steht das prädikative Wort klein: „${m.expected}“.`,
            en: `After “sein”, “werden” or “bleiben” the predicative word is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0025': {
    kurz: { de: 'Substantiviertes Adjektiv groß.', en: 'Nominalised adjective is capitalised.' },
    waehle: (m) => {
      if (!m.expected) return null;
      // F11: no quantity word stands in front; the reason is the use as a noun with the relative clause behind it.
      if (m.structure === 'einzig-relativsatz')
        return {
          id: 'OG-TPL-ORTHO-0025-B',
          de: `„${m.anchor}“ steht hier wie ein Substantiv, mit dem Artikel davor und dem Relativsatz dahinter. Meint es kein Nomen aus dem Zusammenhang, wird es großgeschrieben: „${m.expected}“.`,
          en: `“${m.anchor}” stands here like a noun, with the article before it and the relative clause behind it. Unless it refers to a noun in the context, it is capitalised: “${m.expected}”.`,
          kurz: { de: '„einzig-“ als Substantiv groß.', en: 'Nominalised “einzig-” is capitalised.' },
        };
      return {
        id: 'OG-TPL-ORTHO-0025-A',
        de: `Das substantivierte Adjektiv nach diesem Wort wird großgeschrieben: „${m.expected}“.`,
        en: `The nominalised adjective after this word is capitalised: “${m.expected}”.`,
      };
    },
  },
  'OG-DE-ORTHO-0026': {
    kurz: { de: 'Substantivierter Superlativ groß.', en: 'Nominalised superlative is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0026-A',
            de: `Der substantivierte Superlativ nach dem Possessivpronomen wird großgeschrieben: „${m.expected}“.`,
            en: `The nominalised superlative after the possessive pronoun is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0090': {
    kurz: {
      de: 'Adjektiv aus Personennamen: klein oder mit Apostroph groß.',
      en: 'Adjective from a personal name: lower case, or capitalised with an apostrophe.',
    },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0090-A',
            de: `Adjektive aus Personennamen auf -isch oder -sch werden kleingeschrieben („${m.expected}“). Mit Apostroph wird der Name groß geschrieben (Beispiel: „Darwin’sche“).`,
            en: `Adjectives formed from personal names with -isch or -sch are written in lower case (“${m.expected}”). With an apostrophe the name is capitalised (for example “Darwin’sche”).`,
          }
        : null,
  },
  'OG-DE-ORTHO-0027': {
    kurz: { de: 'am + Superlativ klein.', en: 'am + superlative is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0027-A',
            de: `Der Superlativ nach „am“ ist ein Adverb und wird kleingeschrieben: „${m.expected}“.`,
            en: `The superlative after “am” is an adverb and is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0028': {
    kurz: { de: 'Substantiviertes Ordinalzahlwort groß.', en: 'Nominalised ordinal word is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0028-A',
            de: `Das Ordinalzahlwort steht hier als Nomen und wird großgeschrieben: „${m.expected}“.`,
            en: `The ordinal word stands as a noun and is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0029': {
    kurz: { de: 'Zahlsubstantiv groß.', en: 'Number noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0029-A',
            de: `Das Zahlsubstantiv wird großgeschrieben: „${m.expected}“.`,
            en: `The number noun is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0030': {
    kurz: { de: 'Viertel als Nomen groß.', en: 'Viertel as a noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0030-A',
            de: `Als Nomen mit Ergänzung wird „Viertel“ großgeschrieben: „${m.expected}“.`,
            en: `As a noun with a complement “Viertel” is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0031': {
    kurz: { de: 'Monat, Jahreszeit, Wochentag groß.', en: 'Month, season, weekday is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0031-A',
            de: `Monat, Jahreszeit oder Wochentag steht als Nomen und wird großgeschrieben: „${m.expected}“.`,
            en: `The month, season or weekday is a noun and is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0032': {
    kurz: { de: 'Sprachbezeichnung groß.', en: 'Language name is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0032-A',
            de: `Als Sprachbezeichnung nach „auf“ wird „Deutsch“ großgeschrieben: „${m.expected}“.`,
            en: `As a language name after “auf” “Deutsch” is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0033': {
    kurz: { de: 'Paarformel für Personen groß.', en: 'Pair formula for persons is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0033-A',
            de: `Die feste Paarformel für Personen wird großgeschrieben: „${m.expected}“.`,
            en: `The fixed pair for persons is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0034': {
    kurz: { de: 'Feste Wortfügung als Nomen groß.', en: 'Fixed phrase as a noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0034-A',
            de: `Die feste substantivierte Wortfügung wird großgeschrieben: „${m.expected}“.`,
            en: `The fixed nominalised phrase is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0035': {
    kurz: { de: 'Geografisches Adjektiv groß.', en: 'Geographic adjective is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0035-A',
            de: `Das Adjektiv aus einem Ortsnamen auf -er ist Teil eines Eigennamens und wird großgeschrieben: „${m.expected}“.`,
            en: `The adjective from a place name ending in -er is part of a proper name and is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0036': {
    kurz: { de: 'Fester Titel oder Feiertag groß.', en: 'Fixed title or holiday is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0036-A',
            de: `Der feste Titel oder Feiertag wird großgeschrieben: „${m.expected}“.`,
            en: `The fixed title or holiday is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0037': {
    kurz: { de: 'Nationalitätsnomen groß.', en: 'Nationality noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0037-A',
            de: `Die Bezeichnung einer Person nach ihrer Nationalität wird als Nomen großgeschrieben: „${m.expected}“.`,
            en: `A name for a person by nationality is capitalised as a noun: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0038': {
    kurz: { de: 'Du-Anrede klein.', en: 'Informal address is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0038-A',
            de: `Die vertrauliche Anrede wird außerhalb von Briefen kleingeschrieben: „${m.expected}“.`,
            en: `The informal form of address is written in lower case outside letters: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0039': {
    kurz: { de: 'Attributives Adjektiv klein.', en: 'Attributive adjective is lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0039-A',
            de: `Das Adjektiv steht attributiv und wird kleingeschrieben: „${m.expected}“.`,
            en: `The adjective is attributive and is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0040': {
    kurz: { de: 'Nomen groß.', en: 'Noun is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0040-A',
            de: `Das Nomen nach dem Artikel wird großgeschrieben: „${m.expected}“.`,
            en: `The noun after the article is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0041': {
    kurz: { de: 'Direkte Rede groß.', en: 'Direct speech is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0041-A',
            de: `Direkte Rede nach dem Doppelpunkt beginnt mit einem großen Buchstaben: „${m.expected}“.`,
            en: `Direct speech after the colon begins with a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0042': {
    kurz: { de: 'Briefanrede: klein weiter.', en: 'Letter salutation: continue in lower case.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0042-A',
            de: `Nach dem Komma der Briefanrede folgt ein kleingeschriebenes Wort: „${m.expected}“.`,
            en: `After the comma of the salutation the word is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0043': {
    kurz: { de: 'Briefanrede ohne Titel.', en: 'Salutation without title.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0043-A',
            de: `In der förmlichen Briefanrede steht vor dem Namen „Herr“ oder „Frau“, zum Beispiel „${m.expected}“.`,
            en: `In a formal salutation the name is preceded by “Herr” or “Frau”, for example “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0044': {
    kurz: { de: 'Feste Fügung.', en: 'Fixed phrase.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0044-A',
            de: `Die feste Fügung wird so geschrieben: „${m.expected}“.`,
            en: `The fixed phrase is written as: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0045': {
    kurz: { de: 'Wochentag und Tageszeit als Nomen.', en: 'Weekday and time of day as a noun.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0045-A',
            de: `Das Wort aus Wochentag und Tageszeit ist ein Nomen und wird großgeschrieben: „${m.expected}“.`,
            en: `The word made of weekday and time of day is a noun and is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0046': {
    kurz: { de: 'Substantiv in fester Fügung groß.', en: 'Noun in a fixed phrase is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0046-A',
            de: `Das Substantiv der festen Fügung wird großgeschrieben: „${m.expected}“.`,
            en: `The noun of the fixed phrase is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0047': {
    kurz: { de: 'Feste Wendung mit Adjektiv groß.', en: 'Fixed phrase with adjective is capitalised.' },
    waehle: (m) =>
      m.expected
        ? {
            id: 'OG-TPL-ORTHO-0047-A',
            de: `Das substantivierte Adjektiv der festen Wendung wird großgeschrieben: „${m.expected}“.`,
            en: `The nominalised adjective of the fixed phrase is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  // >>> B-D1 END
  // >>> B-A1 (Verwechslungen Wortart/Satzbau, Katalog A5/A6, Fachurteil G27): Vorlagen je Regel; ohne passendes Merkmal
  // greift die allgemeine Erklärung der Engine (kein Wahrscheinlichkeitswort).
  'OG-DE-KONTEXT-0009': verwechsVorlage(
    'KONTEXT-0009',
    '„fiel“ statt „viel“ (Präteritum von fallen).',
    '“fiel” instead of “viel” (preterite of “fallen”).',
    (m) =>
      m.structure === 'finitum' && m.subject
        ? {
            de: `„viel“ steht hier als einziges Verb des Teilsatzes nach dem Subjekt „${m.subject}“. Gemeint ist das Präteritum „fiel“ von „fallen“.`,
            en: `“viel” stands here as the only verb of the clause after the subject “${m.subject}”. The preterite “fiel” of “fallen” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0010': verwechsVorlage(
    'KONTEXT-0010',
    '„Tod“ (Nomen) statt „tot“ nach Artikel, „tot“ nach Kopula.',
    '“Tod” (noun) instead of “tot” after an article; “tot” after a copula.',
    (m) =>
      m.anchor === 'tot' && m.article
        ? {
            de: `„tot“ folgt hier auf den Artikel „${m.article}“. Gemeint ist das Nomen „Tod“.`,
            en: `“tot” follows the article “${m.article}” here. The noun “Tod” is meant.`,
          }
        : m.anchor === 'Tod' && m.verb
          ? {
              de: `„Tod“ steht hier als Prädikat nach „${m.verb}“. Gemeint ist das Adjektiv „tot“.`,
              en: `“Tod” stands here as the predicate after “${m.verb}”. The adjective “tot” is meant.`,
            }
          : null
  ),
  'OG-DE-KONTEXT-0011': verwechsVorlage(
    'KONTEXT-0011',
    '„statt“ nach „findet“ oder „Stadt“ statt „statt“ nach Präposition.',
    '“statt” after “findet” or “Stadt” instead of “statt” after a preposition.',
    (m) =>
      m.anchor === 'Stadt' && m.verb
        ? {
            de: `„Stadt“ folgt hier auf „${m.verb}“. Gemeint ist die Verbzusatz-Form „statt“ (stattfinden).`,
            en: `“Stadt” follows “${m.verb}” here. The particle “statt” (stattfinden) is meant.`,
          }
        : m.anchor === 'statt' && m.preposition
          ? {
              de: `„statt“ steht hier nach dem Artikel und der Präposition „${m.preposition}“. Gemeint ist das Nomen „Stadt“.`,
              en: `“statt” stands here after the article and the preposition “${m.preposition}”. The noun “Stadt” is meant.`,
            }
          : null
  ),
  'OG-DE-KONTEXT-0012': verwechsVorlage(
    'KONTEXT-0012',
    '„ihm“ statt „im“ nach Verb mit Dativobjekt.',
    '“ihm” instead of “im” after a verb with dative object.',
    (m) =>
      m.verb && m.object
        ? {
            de: `Nach „${m.verb}“ steht ein Dativobjekt; es folgt „${m.object}“. Gemeint ist das Personalpronomen „ihm“.`,
            en: `After “${m.verb}” a dative object follows, here “${m.object}”. The personal pronoun “ihm” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0013': verwechsVorlage(
    'KONTEXT-0013',
    '„ihn“ statt „in“ nach finitem Verb vor einer Partikel.',
    '“ihn” instead of “in” after a finite verb before a particle.',
    (m) =>
      m.verb && m.particle
        ? {
            de: `„in“ steht hier als Objekt nach „${m.verb}“ vor „${m.particle}“. Gemeint ist das Pronomen „ihn“.`,
            en: `“in” stands here as the object after “${m.verb}” before “${m.particle}”. The pronoun “ihn” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0014': verwechsVorlage(
    'KONTEXT-0014',
    '„ihr“ (Dativpronomen) statt „ihre“ vor Artikel-Objekt.',
    '“ihr” (dative pronoun) instead of “ihre” before an article object.',
    (m) =>
      m.object
        ? {
            de: `„ihre“ ist hier kein Possessiv, denn es folgt „${m.object}“. Gemeint ist das Dativpronomen „ihr“.`,
            en: `“ihre” is not a possessive here, because “${m.object}” follows. The dative pronoun “ihr” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0015': verwechsVorlage(
    'KONTEXT-0015',
    '„Mann“ (Nomen) statt „man“ nach Artikel.',
    '“Mann” (noun) instead of “man” after an article.',
    (m) =>
      m.article
        ? {
            de: `„man“ folgt hier auf „${m.article}“. Gemeint ist das Nomen „Mann“; das Pronomen „man“ kann nicht nach einem Artikel stehen.`,
            en: `“man” follows “${m.article}” here. The noun “Mann” is meant; the pronoun “man” cannot follow an article.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0016': verwechsVorlage(
    'KONTEXT-0016',
    '„isst“ statt „ist“ vor einem Akkusativ-Objekt.',
    '“isst” instead of “ist” before an accusative object.',
    (m) =>
      m.object
        ? {
            de: `„ist“ steht hier vor dem Akkusativ-Objekt „${m.object}“. Gemeint ist das Verb „essen“ (isst).`,
            en: `“ist” stands here before the accusative object “${m.object}”. The verb “essen” (isst) is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0017': verwechsVorlage(
    'KONTEXT-0017',
    '„fasst“ statt „fast“ vor einem Akkusativ-Objekt.',
    '“fasst” instead of “fast” before an accusative object.',
    (m) =>
      m.object
        ? {
            de: `„fast“ steht hier vor dem Akkusativ-Objekt „${m.object}“. Gemeint ist das Verb „fassen“ (fasst).`,
            en: `“fast” stands here before the accusative object “${m.object}”. The verb “fassen” (fasst) is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0018': verwechsVorlage(
    'KONTEXT-0018',
    '„waren“ (Verb) statt „Waren“ nach „sie“ oder „wir“.',
    '“waren” (verb) instead of “Waren” after “sie” or “wir”.',
    (m) =>
      m.subject
        ? {
            de: `Nach dem Subjekt „${m.subject}“ steht die Verbform „waren“ (Präteritum von sein), nicht das Nomen „Waren“.`,
            en: `After the subject “${m.subject}” the verb form “waren” (preterite of sein) is meant, not the noun “Waren”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0019': verwechsVorlage(
    'KONTEXT-0019',
    '„Wagen“ (Nomen) statt „wagen“ (Verb) nach Artikel.',
    '“Wagen” (noun) instead of “wagen” (verb) after an article.',
    (m) =>
      m.structure === 'nomen'
        ? {
            de: `„wagen“ folgt hier auf einen Artikel oder Possessiv. Gemeint ist das Nomen „Wagen“.`,
            en: `“wagen” follows an article or possessive here. The noun “Wagen” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0020': verwechsVorlage(
    'KONTEXT-0020',
    '„Leben“ (Nomen) oder Verbform „lebt“/„lebe“ statt „Leben“.',
    '“Leben” (noun), or the verb form “lebt”/“lebe” instead of “Leben”.',
    (m) =>
      m.subject
        ? {
            de: `Nach dem Personalpronomen „${m.subject}“ folgt hier eine Verbform. Gemeint ist die Verbform von „leben“.`,
            en: `After the personal pronoun “${m.subject}” a verb form is meant here (of “leben”).`,
          }
        : m.structure === 'nomen'
          ? {
              de: `„leben“ folgt hier auf einen Artikel. Gemeint ist das Nomen „Leben“.`,
              en: `“leben” follows an article here. The noun “Leben” is meant.`,
            }
          : null
  ),
  'OG-DE-KONTEXT-0021': verwechsVorlage(
    'KONTEXT-0021',
    '„Rad“ statt „Rat“ nach „fahren“ (Rad fahren).',
    '“Rad” instead of “Rat” after “fahren” (to ride a bike).',
    (m) =>
      m.verb
        ? {
            de: `Nach „${m.verb}“ ist „Rat“ nicht möglich. Die feste Wendung „Rad fahren“ ist gemeint: „Rad“.`,
            en: `After “${m.verb}” the noun “Rat” is not possible. The fixed phrase “Rad fahren” is meant: “Rad”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0022': verwechsVorlage(
    'KONTEXT-0022',
    '„Weg“ (Nomen) statt „weg“ (Adverb) nach Artikel.',
    '“Weg” (noun) instead of “weg” (adverb) after an article.',
    (m) =>
      m.structure === 'nomen'
        ? {
            de: `„weg“ folgt hier auf einen Artikel oder Possessiv. Gemeint ist das Nomen „Weg“.`,
            en: `“weg” follows an article or possessive here. The noun “Weg” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0023': verwechsVorlage(
    'KONTEXT-0023',
    '„Recht“ (Nomen) statt „recht“.',
    '“Recht” (noun) instead of “recht”.',
    (m) =>
      m.structure === 'nomen'
        ? {
            de: `„recht“ steht hier als Nomen (Recht auf etwas, ein Recht). Gemeint ist „Recht“.`,
            en: `“recht” stands here as a noun (a right to something). “Recht” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0024': verwechsVorlage(
    'KONTEXT-0024',
    '„Wert“ (Nomen) statt „wert“ (Adjektiv), oder „wert“ statt „Wert“.',
    '“Wert” (noun) instead of “wert” (adjective), or “wert” instead of “Wert”.',
    (m) =>
      m.structure === 'praedikativ' && m.verb
        ? {
            de: `„Wert“ steht hier als Prädikat nach „${m.verb}“ vor „zu“. Gemeint ist das Adjektiv „wert“.`,
            en: `“Wert” stands here as the predicate after “${m.verb}” before “zu”. The adjective “wert” is meant.`,
          }
        : m.structure === 'nomen'
          ? {
              de: `„wert“ folgt hier auf einen Artikel. Gemeint ist das Nomen „Wert“.`,
              en: `“wert” follows an article here. The noun “Wert” is meant.`,
            }
          : null
  ),
  'OG-DE-KONTEXT-0025': verwechsVorlage(
    'KONTEXT-0025',
    '„Freude“ (Nomen, Singular) statt „Freunde“ (Plural) nach „eine“.',
    '“Freude” (noun, singular) instead of “Freunde” (plural) after “eine”.',
    (m) =>
      m.article
        ? {
            de: `Nach „${m.article}“ folgt ein Singular. Gemeint ist das Nomen „Freude“.`,
            en: `After “${m.article}” a singular follows. The noun “Freude” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0026': verwechsVorlage(
    'KONTEXT-0026',
    '„für“ (Präposition) statt „führ“ (Imperativ).',
    '“für” (preposition) instead of “führ” (imperative).',
    (m) =>
      m.verb && m.object
        ? {
            de: `„führ“ steht hier nach „${m.verb}“ vor „${m.object}“. Gemeint ist die Präposition „für“.`,
            en: `“führ” stands here after “${m.verb}” before “${m.object}”. The preposition “für” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0027': verwechsVorlage(
    'KONTEXT-0027',
    '„lieber“ (Komparativ) statt „liebe“.',
    '“lieber” (comparative) instead of “liebe”.',
    (m) =>
      m.verb && m.object
        ? {
            de: `„liebe“ folgt hier auf „${m.verb}“ und passt nicht zu „${m.object}“. Gemeint ist der Komparativ „lieber“.`,
            en: `“liebe” follows “${m.verb}” here and does not agree with “${m.object}”. The comparative “lieber” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0028': verwechsVorlage(
    'KONTEXT-0028',
    '„neuen“ (Adjektiv) statt „neun“ (Zahl) nach unbestimmtem Artikel.',
    '“neuen” (adjective) instead of “neun” (number) after an indefinite article.',
    (m) =>
      m.article && m.object
        ? {
            de: `Nach dem unbestimmten Artikel „${m.article}“ steht das Adjektiv „neu“, nicht die Zahl „neun“, vor „${m.object}“.`,
            en: `After the indefinite article “${m.article}” the adjective “neu”, not the number “neun”, stands before “${m.object}”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0029': verwechsVorlage(
    'KONTEXT-0029',
    '„schöne“ (Adjektiv) statt „schone“ (Verb) nach Artikel.',
    '“schöne” (adjective) instead of “schone” (verb) after an article.',
    (m) =>
      m.article
        ? {
            de: `„schone“ steht hier nach „${m.article}“ und ist ein Adjektiv. Gemeint ist „schöne“.`,
            en: `“schone” stands here after “${m.article}” and is an adjective. “schöne” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0030': verwechsVorlage(
    'KONTEXT-0030',
    '„sie“ (Pronomen) statt „sei“ (Konjunktiv) am Teilsatzanfang.',
    '“sie” (pronoun) instead of “sei” (subjunctive) at the start of the clause.',
    (m) =>
      m.verb
        ? {
            de: `„sei“ steht hier als Subjekt vor „${m.verb}“. Gemeint ist das Pronomen „sie“.`,
            en: `“sei” stands here as the subject before “${m.verb}”. The pronoun “sie” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0031': verwechsVorlage(
    'KONTEXT-0031',
    '„Sicht“ (Nomen) statt „sich“ (Reflexivpronomen) nach Possessiv im Dativ.',
    '“Sicht” (noun) instead of “sich” (reflexive pronoun).',
    (m) =>
      m.article
        ? {
            de: `„sich“ folgt hier auf „${m.article}“. Gemeint ist das Nomen „Sicht“ (aus meiner Sicht).`,
            en: `“sich” follows “${m.article}” here. The noun “Sicht” (from my point of view) is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0032': verwechsVorlage(
    'KONTEXT-0032',
    '„sonnt“ (Verb sich sonnen) statt „sonst“ vor „sich“.',
    '“sonnt” (verb sich sonnen) instead of “sonst” before “sich”.',
    (m) =>
      m.subject
        ? {
            de: `Nach dem Subjekt „${m.subject}“ und vor „sich“ steht das Verb „sich sonnen“. Gemeint ist „sonnt“ (bzw. die passende Form).`,
            en: `After the subject “${m.subject}” and before “sich” the verb “sich sonnen” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0033': verwechsVorlage(
    'KONTEXT-0033',
    '„strikte“ (Adjektiv) statt „strickte“ (Verb) nach Artikel.',
    '“strikte” (adjective) instead of “strickte” (verb) after an article.',
    (m) =>
      m.article
        ? {
            de: `„strickte“ steht hier nach „${m.article}“ und ist ein Adjektiv. Gemeint ist „strikte“.`,
            en: `“strickte” stands here after “${m.article}” and is an adjective. “strikte” is meant.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0034': verwechsVorlage(
    'KONTEXT-0034',
    '„Sicht“ statt „Sucht“ in der Wendung auf lange Sicht.',
    '“Sicht” instead of “Sucht” in the phrase “auf lange Sicht”.',
    (m) =>
      m.phrase
        ? {
            de: `In der festen Wendung „auf lange Sicht“ ist „Sicht“ gemeint, nicht „Sucht“.`,
            en: `In the fixed phrase “auf lange Sicht” “Sicht” is meant, not “Sucht”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0035': verwechsVorlage(
    'KONTEXT-0035',
    '„uns“ (Pronomen) statt „und“ nach „wir“ und reflexivem Verb.',
    '“uns” (pronoun) instead of “und” after “wir” and a reflexive verb.',
    (m) =>
      m.verb
        ? {
            de: `„wir ${m.verb} und …“: Das reflexive Verb „${m.verb}“ braucht das Pronomen „uns“, nicht die Konjunktion „und“.`,
            en: `“wir ${m.verb} und …”: the reflexive verb “${m.verb}” needs the pronoun “uns”, not the conjunction “und”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0036': verwechsVorlage(
    'KONTEXT-0036',
    '„waren“ (Präteritum von sein) statt „wahren“ (Verb) vor Prädikativ.',
    '“waren” (preterite of sein) instead of “wahren” (verb) before a predicative adjective.',
    (m) =>
      m.subject
        ? {
            de: `Nach dem Subjekt „${m.subject}“ folgt ein Prädikativ. Gemeint ist die Verbform „waren“ von „sein“, nicht „wahren“.`,
            en: `After the subject “${m.subject}” a predicative adjective follows. The verb form “waren” of “sein” is meant, not “wahren”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0037': verwechsVorlage(
    'KONTEXT-0037',
    '„weist“ (weisen) statt „weißt“ (wissen) vor „auf“.',
    '“weist” (weisen) instead of “weißt” (wissen) before “auf”.',
    (m) =>
      m.subject
        ? {
            de: `Nach „${m.subject}“ und vor „auf“ ist das Verb „weisen“ gemeint: „weist“ (hinweisen, aufweisen).`,
            en: `After “${m.subject}” and before “auf” the verb “weisen” is meant: “weist” (to point out).`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0038': verwechsVorlage(
    'KONTEXT-0038',
    '„bereit“ statt „breit“ in der Wendung sich bereit erklären.',
    '“bereit” instead of “breit” in the phrase “sich bereit erklären”.',
    (m) =>
      m.verb
        ? {
            de: `In der festen Wendung „sich bereit erklären“ ist „bereit“ gemeint, nicht „breit“ (nach „${m.verb}“).`,
            en: `In the fixed phrase “sich bereit erklären” “bereit” is meant, not “breit” (after “${m.verb}”).`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0039': verwechsVorlage(
    'KONTEXT-0039',
    '„Grat“ statt „Grad“ in der Wendung schmaler Grat.',
    '“Grat” instead of “Grad” in the phrase “schmaler Grat”.',
    (m) =>
      m.adjective
        ? {
            de: `In der festen Wendung „${m.adjective} Grat“ (Bergkamm) ist „Grat“ gemeint, nicht „Grad“.`,
            en: `In the fixed phrase “${m.adjective} Grat” (ridge) “Grat” is meant, not “Grad”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0040': verwechsVorlage(
    'KONTEXT-0040',
    '„Muße“ statt „Muse“ in der Wendung Zeit und Muße.',
    '“Muße” instead of “Muse” in the phrase “Zeit und Muße”.',
    (m) =>
      m.phrase
        ? {
            de: `In der festen Wendung „Zeit und Muße“ ist „Muße“ (Ruhe) gemeint, nicht „Muse“.`,
            en: `In the fixed phrase “Zeit und Muße” “Muße” (leisure) is meant, not “Muse”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0041': verwechsVorlage(
    'KONTEXT-0041',
    '„Riegel“ statt „Regel“ in der Wendung Schloss und Riegel.',
    '“Riegel” instead of “Regel” in the phrase “Schloss und Riegel”.',
    (m) =>
      m.phrase
        ? {
            de: `In der festen Wendung „Schloss und Riegel“ ist „Riegel“ gemeint, nicht „Regel“.`,
            en: `In the fixed phrase “Schloss und Riegel” “Riegel” is meant, not “Regel”.`,
          }
        : null
  ),
  'OG-DE-KONTEXT-0042': verwechsVorlage(
    'KONTEXT-0042',
    '„Weise“ statt „Wiese“ in der Wendung Art und Weise.',
    '“Weise” instead of “Wiese” in the phrase “Art und Weise”.',
    (m) =>
      m.phrase
        ? {
            de: `In der festen Wendung „Art und Weise“ ist „Weise“ (Methode) gemeint, nicht „Wiese“.`,
            en: `In the fixed phrase “Art und Weise” “Weise” (way) is meant, not “Wiese”.`,
          }
        : null
  ),
  // >>> B-D1 END
  // >>> P1 BEGIN (Paket 1 „Drei Grundfälle“, R3): „das“ statt „dass“ vor einem Nomen ohne Verbletztsatz.
  'OG-DE-KONTEXT-0043': {
    kurz: { de: '„das“ statt „dass“ vor dem Nomen.', en: '“das” instead of “dass” before the noun.' },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'nomen'
        ? {
            id: 'OG-TPL-KONTEXT-0043-A',
            de: `„${m.anchor}“ ist hier der Artikel „${m.expected}“ vor dem sächlichen Nomen „${m.subject ?? ''}“, kein Bindewort: im Teilsatz fehlt ein Verb.`,
            en: `“${m.anchor}” is the article “${m.expected}” here, before the neuter noun “${m.subject ?? ''}”, not a conjunction: the clause has no verb.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0025': {
    kurz: { de: 'Pronomen und Verb passen nicht zusammen.', en: 'The pronoun and the verb do not agree.' },
    waehle: (m) =>
      m.pronoun && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0025-A',
            de: `Das Pronomen „${m.pronoun}“ verlangt die Verbform „${m.expected}“; „${m.verb}“ passt in Person und Zahl nicht.`,
            en: `The pronoun “${m.pronoun}” requires the verb form “${m.expected}”; “${m.verb}” does not match in person and number.`,
          }
        : null,
  },
  // >>> P1 END
  'OG-DE-ORTHO-0048': {
    kurz: {
      de: 'Ein Verb oder prädikatives Adjektiv ist mitten im Satz großgeschrieben.',
      en: 'A verb or predicative adjective is capitalised in the middle of the sentence.',
    },
    waehle: (m) =>
      m.anchor && m.expected && (m.structure === 'finites-verb' || m.structure === 'praedikativ')
        ? {
            id: 'OG-TPL-ORTHO-0048-A',
            de: `„${m.anchor}“ steht hier als ${m.structure === 'finites-verb' ? 'finites Verb' : 'prädikatives Adjektiv oder Partizip'} und wird klein geschrieben („${m.expected}“).`,
            en: `“${m.anchor}” stands here as a ${m.structure === 'finites-verb' ? 'finite verb' : 'predicative adjective or participle'} and is written in lower case (“${m.expected}”).`,
          }
        : null,
  },
  // >>> P2a END
  // >>> P3a (K16, Paket 3a): Partikel mit Partizip II und „irgend“ (ortho/partikel.rs)
  'OG-DE-ORTHO-0049': {
    kurz: {
      de: 'Verbpartikel und Partizip II (oder Präteritum) werden zusammengeschrieben.',
      en: 'A verb particle and a past participle (or past tense) are written together.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'partizip'
        ? {
            id: 'OG-TPL-ORTHO-0049-A',
            de: `Die Verbpartikel wird mit dem Partizip zusammengeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The verb particle is written together with the participle: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0050': {
    kurz: {
      de: '„irgend“ wird mit dem Folgewort zusammengeschrieben.',
      en: '“irgend” is written together with the following word.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'irgend'
        ? {
            id: 'OG-TPL-ORTHO-0050-A',
            de: `„${m.expected}“ wird zusammengeschrieben statt „${m.anchor}“.`,
            en: `“${m.expected}” is written as one word instead of “${m.anchor}”.`,
          }
        : null,
  },
  // >>> P3a END
  // >>> P7b (K69, K34): -weise getrennt und Lexikonkompositum getrennt (ortho/paket7b.rs)
  'OG-DE-ORTHO-0051': {
    kurz: {
      de: '„-weise“ wird mit dem vorangehenden Wort zusammengeschrieben.',
      en: 'The suffix “-weise” is written together with the preceding word.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'weise'
        ? {
            id: 'OG-TPL-ORTHO-0051-A',
            de: `„${m.expected}“ wird zusammengeschrieben statt „${m.anchor}“.`,
            en: `“${m.expected}” is written as one word instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0052': {
    kurz: {
      de: 'Zwei Substantive können ein Kompositum bilden, das zusammengeschrieben wird.',
      en: 'Two nouns may form a compound that is written as one word.',
    },
    waehle: (m) =>
      !(m.anchor && m.expected)
        ? null
        : m.structure === 'kompositum'
          ? {
              id: 'OG-TPL-ORTHO-0052-A',
              de: `„${m.expected}“ könnte zusammengeschrieben werden statt „${m.anchor}“.`,
              en: `“${m.expected}” may be written as one word instead of “${m.anchor}”.`,
            }
          : m.structure === 'kompositum-gesichert'
            ? {
                id: 'OG-TPL-ORTHO-0052-B',
                de: `„${m.expected}“ ist ein feststehendes Kompositum und wird zusammengeschrieben statt „${m.anchor}“.`,
                en: `“${m.expected}” is an established compound and is written as one word instead of “${m.anchor}”.`,
              }
            : m.structure === 'durchkopplung-au-pair'
              ? {
                  id: 'OG-TPL-ORTHO-0052-C',
                  de: `Zusammensetzungen mit „Au-pair“ werden durchgekoppelt: „${m.expected}“ statt „${m.anchor}“.`,
                  en: `Compounds with “Au-pair” are hyphenated throughout: “${m.expected}” instead of “${m.anchor}”.`,
                }
              : null,
  },
  'OG-DE-ZEICHEN-0038': {
    kurz: {
      de: 'Das Zollzeichen ″ steht an der Stelle eines Anführungszeichens.',
      en: 'The inch mark ″ is used in place of a quotation mark.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure
        ? {
            id: 'OG-TPL-ZEICHEN-0038-A',
            de: `Statt des Zollzeichens steht hier das Anführungszeichen ${m.expected}.`,
            en: `Use the quotation mark “${m.expected}” instead of the inch mark.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0045': {
    kurz: {
      de: '„kein“ verneint das Substantiv; „nicht“ könnte hier falsch sein.',
      en: '“kein” negates the noun; “nicht” may be wrong here.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'kein-nomen'
        ? {
            id: 'OG-TPL-KONTEXT-0045-A',
            de: `Vor dem Substantiv könnte „${m.expected}“ statt „${m.anchor}“ gemeint sein.`,
            en: `Before the noun “${m.expected}” may be meant instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0046': {
    kurz: {
      de: '„ob“ leitet die indirekte Frage ein; „wenn“ könnte hier falsch sein.',
      en: '“ob” introduces the indirect question; “wenn” may be wrong here.',
    },
    waehle: (m) =>
      m.anchor && m.expected && m.structure === 'indirekte-frage'
        ? {
            id: 'OG-TPL-KONTEXT-0046-A',
            de: `In der indirekten Frage könnte „${m.expected}“ statt „${m.anchor}“ gemeint sein.`,
            en: `In the indirect question “${m.expected}” may be meant instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0037': {
    kurz: {
      de: 'Zwischen zwei gleichrangigen Nominalgruppen fehlt ein Komma.',
      en: 'A comma is missing between two parallel noun groups.',
    },
    waehle: (m) =>
      m.anchor && m.structure === 'np-reihung'
        ? {
            id: 'OG-TPL-KOMMA-0037-A',
            de: `Nach „${m.anchor}“ steht ein Komma, weil die folgende Nominalgruppe eine Reihung eröffnet.`,
            en: `A comma follows “${m.anchor}”, because the following noun group opens a series.`,
          }
        : null,
  },
  // >>> P7b END
  // >>> P13 BEGIN (Paket 13, Ziel B)
  'OG-DE-KASUS-0026': {
    kurz: {
      de: 'Nach einer Dativpräposition steht das Pluralnomen im Dativ Plural.',
      en: 'After a dative preposition the plural noun takes the dative plural.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0026-A',
            de: `Nach „${m.conjunction}“ steht der Dativ Plural: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “${m.conjunction}” the dative plural is required: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0038': {
    kurz: {
      de: 'Vor „aber“ zwischen zwei Hauptsätzen steht ein Komma.',
      en: 'A comma belongs before “aber” between two main clauses.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0038-A',
            de: `Vor „${m.conjunction}“ steht ein Komma, weil zwei Hauptsätze verbunden werden: „${m.expected}“.`,
            en: `A comma belongs before “${m.conjunction}”, because two main clauses are joined: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0028': {
    kurz: {
      de: 'Feste Briefformel: die Wortformen passen nicht.',
      en: 'Fixed letter formula: the word forms do not fit.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0028-A',
            de: `In der Briefformel steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `In the letter formula “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0039': {
    kurz: {
      de: 'Nach der Infinitivgruppe am Satzanfang steht ein Komma.',
      en: 'A comma follows the infinitive clause at the start of the sentence.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0039-A',
            de: `Nach „${m.anchor}“ endet die Infinitivgruppe mit „${m.conjunction}“; dort steht ein Komma.`,
            en: `The infinitive clause introduced by “${m.conjunction}” ends after “${m.anchor}”; a comma belongs there.`,
          }
        : null,
  },
  // >>> P13 END
  // >>> P16 BEGIN (Paket 16, Ziel B)
  'OG-DE-KASUS-0027': {
    kurz: { de: 'Das Akkusativobjekt steht im Akkusativ.', en: 'The direct object takes the accusative.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0027-A',
            de: `Nach „${m.verb}“ steht das Objekt im Akkusativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “${m.verb}” the object takes the accusative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  // >>> P16 END
  // >>> P18B BEGIN (Paket 18 Teil B)
  'OG-DE-KOMMA-0040': {
    kurz: { de: 'Vor dem Nebensatz steht ein Komma.', en: 'A comma belongs before the subordinate clause.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0040-A',
            de: `Vor „${m.conjunction}“ steht ein Komma, weil ein Nebensatz beginnt: „${m.anchor},“.`,
            en: `A comma belongs before “${m.conjunction}”, because a subordinate clause begins: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0041': {
    kurz: { de: 'Vor dem Nebensatz steht ein Komma.', en: 'A comma belongs before the subordinate clause.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0041-A',
            de: `Vor „${m.conjunction}“ beginnt ein Nebensatz (Verb am Ende: „${m.verb}“); davor steht ein Komma.`,
            en: `A subordinate clause begins with “${m.conjunction}” (verb at the end: “${m.verb}”); a comma belongs before it.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0042': {
    kurz: {
      de: 'Die Infinitivgruppe wird mit Komma abgetrennt.',
      en: 'The infinitive clause is separated by a comma.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0042-A',
            de: `Die Infinitivgruppe mit „${m.conjunction}“ und „${m.verb}“ wird durch ein Komma abgetrennt: „${m.anchor},“.`,
            en: `The infinitive clause with “${m.conjunction}” and “${m.verb}” is set off by a comma: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0043': {
    kurz: {
      de: 'Vor der entgegensetzenden Konjunktion steht ein Komma.',
      en: 'A comma belongs before the adversative conjunction.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0043-A',
            de: `Vor „${m.conjunction}“ steht ein Komma: „${m.anchor},“.`,
            en: `A comma belongs before “${m.conjunction}”: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0044': {
    kurz: { de: 'Vor dem angeschlossenen Satz steht ein Komma.', en: 'A comma belongs before the attached clause.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0044-A',
            de: `Nach „${m.anchor}“ beginnt ein neuer Satz mit „${m.pronoun}“; davor steht ein Komma.`,
            en: `A new clause with “${m.pronoun}” begins after “${m.anchor}”; a comma belongs before it.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0045': {
    kurz: { de: 'Nach der Anrede steht ein Komma.', en: 'A comma follows the salutation.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0045-A',
            de: `Nach der Anrede „${m.anchor}“ steht ein Komma, weil danach ein neuer Satz beginnt.`,
            en: `A comma follows the salutation “${m.anchor}”, because a new sentence begins.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0047': {
    kurz: { de: 'Hier steht die Konjunktion „dass“.', en: 'The conjunction “dass” belongs here.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KONTEXT-0047-A',
            de: `Nach dem Komma leitet „${m.expected}“ den Nebensatz ein: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After the comma the conjunction “${m.expected}” introduces the clause: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0053': {
    kurz: { de: 'Die Fügung wird anders geschrieben.', en: 'The expression is spelled differently.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ORTHO-0053-A',
            de: `Hier steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `Here “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0054': {
    kurz: {
      de: 'Zusatz, zu und Infinitiv werden zusammengeschrieben.',
      en: 'Prefix, zu and infinitive are written as one word.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ORTHO-0054-A',
            de: `Hier steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `Here “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0001': {
    kurz: { de: 'Das substantivierte Adjektiv wird großgeschrieben.', en: 'The nominalized adjective is capitalized.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0001-A',
            de: `Hier steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `Here “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0002': {
    kurz: { de: 'Der Satz beginnt mit einem Großbuchstaben.', en: 'The sentence begins with a capital letter.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0002-A',
            de: `Das erste Wort des Satzes wird großgeschrieben: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The first word of the sentence is capitalized: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0048': {
    kurz: { de: 'Hier steht eine andere Wortform.', en: 'A different word form belongs here.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KONTEXT-0048-A',
            de: `Hier steht „${m.expected}“ statt „${m.anchor}“.`,
            en: `Here “${m.expected}” is used instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0039': {
    kurz: { de: 'Das Fragezeichen gehört in die Anführung.', en: 'The question mark belongs inside the quotation.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0039-A',
            de: `Das Fragezeichen steht vor dem schließenden Anführungszeichen: „${m.expected}“.`,
            en: `The question mark comes before the closing quotation mark: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P18B END
  // >>> P18A BEGIN (Paket 18 Teil A, Ziel B)
  'OG-DE-KASUS-0028': {
    kurz: { de: 'Die Präposition passt nicht zum Wort.', en: 'The preposition does not go with this word.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0028-A',
            de: `Zu „${m.verb ?? m.noun ?? m.adjective}“ passt die Präposition „${m.conjunction}“ nicht: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The preposition “${m.conjunction}” does not go with “${m.verb ?? m.noun ?? m.adjective}”: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0029': {
    kurz: {
      de: 'Orts- oder Richtungsangabe: die Präposition passt nicht.',
      en: 'Place or direction: the preposition does not fit.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0029-A',
            de: `Hier steht „${m.expected}“ statt „${m.anchor}“ (wohin oder wo).`,
            en: `Here “${m.expected}” is used instead of “${m.anchor}” (direction or place).`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0029': {
    kurz: { de: 'Das Verb passt nicht zum Subjekt.', en: 'The verb does not agree with the subject.' },
    waehle: (m) =>
      m && m.subject && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0029-A',
            de: `Das Subjekt „${m.subject}“ verlangt „${m.expected}“ statt „${m.verb}“.`,
            en: `The subject “${m.subject}” takes “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0026': {
    kurz: { de: 'Dieses Verb bildet das Perfekt mit „haben“.', en: 'This verb forms the perfect with “haben”.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0026-A',
            de: `Das Perfekt von „${m.verb2}“ wird mit „haben“ gebildet: „${m.expected}“ statt „${m.verb}“.`,
            en: `The perfect of “${m.verb2}” is formed with “haben”: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0030': {
    kurz: {
      de: 'Begleiter, Adjektiv und Nomen passen nicht zusammen.',
      en: 'Determiner, adjective and noun do not agree.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0030-A',
            de: `„${m.anchor}“ stimmt in Kasus, Zahl und Genus nicht überein: „${m.expected}“.`,
            en: `“${m.anchor}” does not agree in case, number and gender: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0031': {
    kurz: { de: 'Hier steht ein Artikel zu viel.', en: 'There is one article too many here.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0031-A',
            de: `Nach „${m.conjunction}“ steht nur ein Artikel: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “${m.conjunction}” only one article is used: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  // >>> P18A END
  // >>> P19B BEGIN (Paket 19 Teil B)
  'OG-DE-ZEICHEN-0040': {
    kurz: {
      de: 'Eine direkte Frage endet mit einem Fragezeichen.',
      en: 'A direct question ends with a question mark.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0040-A',
            de: 'Der Satz ist eine direkte Frage; am Ende steht ein Fragezeichen statt des Punktes.',
            en: 'The sentence is a direct question; it ends with a question mark instead of a full stop.',
          }
        : null,
  },
  'OG-DE-ZEICHEN-0041': {
    kurz: { de: 'Als Apostroph dient ’, nicht ´ oder `.', en: 'The apostrophe is ’, not ´ or `.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0041-A',
            de: `Hier steht ein Apostroph; dafür gehört ’ statt ´ oder \` in den Text: ${m.anchor}.`,
            en: `An apostrophe belongs here; use ’ instead of ´ or \`: ${m.anchor}.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0042': {
    kurz: {
      de: 'Vor der schließenden Klammer steht kein Komma und kein Punkt.',
      en: 'No comma or full stop stands before the closing bracket.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0042-A',
            de: `Vor der schließenden Klammer steht kein Komma; ein nötiges Komma des Satzes folgt erst hinter der Klammer.`,
            en: `No comma stands before the closing bracket; a comma needed by the sentence follows the bracket.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0046': {
    kurz: { de: 'Nach der vorangestellten Wortgruppe steht kein Komma.', en: 'No comma follows the fronted phrase.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0046-A',
            de: `Nach „${m.anchor}“ folgt unmittelbar das Verb „${m.verb}“ des Satzes; dazwischen gehört kein Komma.`,
            en: `After “${m.anchor}” the verb “${m.verb}” of the sentence follows directly; no comma belongs in between.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0055': {
    kurz: {
      de: 'Zusammensetzungen mit Abkürzung oder Mehrwortglied bekommen Bindestriche.',
      en: 'Compounds with an abbreviation or multi-word element take hyphens.',
    },
    waehle: (m) =>
      m && m.anchor && m.structure === 'bindestrich-adjektiv-zusammen'
        ? {
            id: 'OG-TPL-ORTHO-0055-B',
            de: `Ein Bindestrich zwischen Nomen und gebeugtem Adjektiv ist nur als Hervorhebung zulässig; üblich ist die Zusammen- und Kleinschreibung: „${m.expected}“.`,
            en: `A hyphen between a noun and an inflected adjective is only allowed for emphasis; the usual spelling is one lower-case word: “${m.expected}”.`,
          }
        : m && m.anchor && m.structure === 'bindestrich-masz-getrennt'
          ? {
              id: 'OG-TPL-ORTHO-0055-C',
              de: `Nach Zahl und Maßangabe steht kein Bindestrich vor dem Adjektiv: „${m.expected}“.`,
              en: `After a number and a unit there is no hyphen before the adjective: “${m.expected}”.`,
            }
          : m && m.anchor
            ? {
                id: 'OG-TPL-ORTHO-0055-A',
                de: `Die Zusammensetzung „${m.anchor}“ wird mit Bindestrich geschrieben: „${m.expected}“.`,
                en: `The compound “${m.anchor}” is written with a hyphen: “${m.expected}”.`,
              }
            : null,
  },
  'OG-DE-ORTHO-0056': {
    kurz: { de: '„derselbe“ wird zusammengeschrieben.', en: '“derselbe” is written as one word.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ORTHO-0056-A',
            de: `Das Pronomen „${m.anchor}“ wird zusammengeschrieben: „${m.expected}“.`,
            en: `The pronoun “${m.anchor}” is written as one word: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0057': {
    kurz: { de: 'Die Wörter werden zusammengeschrieben.', en: 'The words are written together.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ORTHO-0057-A',
            de: `„${m.anchor}“ wird zusammengeschrieben: „${m.expected}“.`,
            en: `“${m.anchor}” is written as one word: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0003': {
    kurz: {
      de: 'Wochentag und Tageszeit werden zusammengeschrieben.',
      en: 'Weekday and time of day are written as one word.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0003-A',
            de: `Wochentag und Tageszeit werden zusammengeschrieben: „${m.expected}“.`,
            en: `Weekday and time of day are written together: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0004': {
    kurz: {
      de: 'Ableitungen auf -er von Ortsnamen werden großgeschrieben.',
      en: 'Derivations in -er from place names are capitalised.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0004-A',
            de: `Die Ableitung „${m.anchor}“ von einem Ortsnamen wird großgeschrieben: „${m.expected}“.`,
            en: `The derivation “${m.anchor}” from a place name is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0047': {
    kurz: {
      de: 'Vor „und“ steht bei gemeinsamem Subjekt kein Komma.',
      en: 'No comma before “und” when the subject is shared.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0047-A',
            de: `Vor „${m.conjunction}“ steht kein Komma: Das Verb „${m.verb}“ teilt das Subjekt mit dem ersten Verb.`,
            en: `No comma belongs before “${m.conjunction}”: the verb “${m.verb}” shares its subject with the first verb.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0049': {
    kurz: { de: 'Hier steht die Konjunktion „dass“.', en: 'The conjunction “dass” belongs here.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KONTEXT-0049-A',
            de: `Vor dem Subjekt beginnt ein Nebensatz; die Konjunktion schreibt man „dass“ (mit ss).`,
            en: `A subordinate clause begins before the subject; the conjunction is spelled “dass” (with ss).`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0043': {
    kurz: {
      de: 'Hinter der Ordnungszahl im Datum steht ein Punkt.',
      en: 'A full stop follows the ordinal number in a date.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0043-A',
            de: `Eine Ordnungszahl in Ziffern vor dem Monat wird mit Punkt geschrieben: „${m.expected}“.`,
            en: `An ordinal number in digits before the month takes a full stop: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0044': {
    kurz: {
      de: 'Bei Namen auf s, ß, x, z zeigt der Apostroph den Genitiv.',
      en: 'For names ending in s, ß, x, z the apostrophe marks the genitive.',
    },
    waehle: (m) =>
      m && m.anchor && m.structure === 'name-genitiv-ohne-s'
        ? {
            id: 'OG-TPL-ZEICHEN-0044-B',
            de: `Hier steht wohl der Genitiv des Namens „${m.anchor}“; er endet auf -s: „${m.expected}“.`,
            en: `This looks like the genitive of the name “${m.anchor}”; it ends in -s: “${m.expected}”.`,
          }
        : m && m.anchor
          ? {
              id: 'OG-TPL-ZEICHEN-0044-A',
              de: `Der Name „${m.anchor}“ endet auf einen s-Laut; der Genitiv wird mit Apostroph geschrieben: „${m.expected}“.`,
              en: `The name “${m.anchor}” ends in an s sound; the genitive takes an apostrophe: “${m.expected}”.`,
            }
          : null,
  },
  'OG-DE-KOMMA-0048': {
    kurz: { de: 'Zwischen Ort und Datum steht ein Komma.', en: 'A comma separates place and date.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0048-A',
            de: `Hinter dem Ort „${m.anchor}“ steht vor dem Datum ein Komma.`,
            en: `A comma belongs after the place “${m.anchor}” before the date.`,
          }
        : null,
  },
  'OG-DE-GROSS-0005': {
    kurz: { de: 'Die wörtliche Rede beginnt großgeschrieben.', en: 'Direct speech begins with a capital letter.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0005-A',
            de: `Die wörtliche Rede am Satzanfang beginnt großgeschrieben: „${m.expected}“.`,
            en: `Direct speech at the start of a sentence begins with a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0049': {
    kurz: {
      de: 'Die Apposition wird auch hinten mit Komma abgetrennt.',
      en: 'The apposition is also closed by a comma.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0049-A',
            de: `Der Einschub wird durch ein Komma-Paar abgetrennt; hinter „${m.anchor}“ fehlt das schließende Komma vor „${m.verb}“.`,
            en: `The parenthetical element is set off by a pair of commas; the closing comma after “${m.anchor}” before “${m.verb}” is missing.`,
          }
        : null,
  },
  'OG-DE-ZEICHEN-0045': {
    kurz: { de: 'Der Bindestrich steht ohne Leerzeichen.', en: 'The hyphen is written without spaces.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0045-A',
            de: `Der Bindestrich verbindet die Wortteile ohne Leerzeichen: „${m.expected}“.`,
            en: `The hyphen joins the word parts without spaces: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0058': {
    kurz: { de: 'Hier fehlt ein Leerzeichen zwischen zwei Wörtern.', en: 'A space is missing between two words.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ORTHO-0058-A',
            de: `„${m.anchor}“ besteht aus zwei Wörtern: „${m.expected}“.`,
            en: `“${m.anchor}” consists of two words: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P19B END
  // >>> P19A BEGIN (Paket 19 Teil A)
  'OG-DE-STELLUNG-0003': {
    kurz: { de: 'Im Nebensatz steht das Verb am Ende.', en: 'In a subordinate clause the verb comes last.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0003-A',
            de: `Im Nebensatz mit „${m.conjunction}“ steht das finite Verb „${m.verb}“ am Ende: „${m.expected}“.`,
            en: `In the subordinate clause with “${m.conjunction}” the finite verb “${m.verb}” comes last: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0004': {
    kurz: {
      de: 'Nach dem Nebensatz steht das Verb vor dem Subjekt.',
      en: 'After the subordinate clause the verb precedes the subject.',
    },
    waehle: (m) =>
      m && m.pronoun && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0004-A',
            de: `Nach dem vorangestellten Nebensatz steht das Verb vor dem Subjekt: „${m.expected}“.`,
            en: `After the fronted subordinate clause the verb precedes the subject: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0005': {
    kurz: { de: 'Das Verb steht an zweiter Stelle.', en: 'The verb comes second.' },
    waehle: (m) =>
      m && m.pronoun && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0005-A',
            de: `Nach dem vorangestellten Satzglied steht das Verb an zweiter Stelle: „${m.expected}“.`,
            en: `After the fronted constituent the verb comes second: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0006': {
    kurz: { de: 'Zwei Einleiter hintereinander.', en: 'Two introducers in a row.' },
    waehle: (m) =>
      m && m.first && m.second
        ? {
            id: 'OG-TPL-STELLUNG-0006-A',
            de: `„${m.first} ${m.second}“: ein Einleiter genügt, streiche „${m.second}“.`,
            en: `“${m.first} ${m.second}”: one introducer is enough, drop “${m.second}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0030': {
    kurz: { de: 'Hier steht der Dativ.', en: 'The dative is needed here.' },
    waehle: (m) =>
      m && m.pronoun && m.expected
        ? {
            id: 'OG-TPL-KASUS-0030-A',
            de: `Nach „${m.verb}“ ist das Personalpronomen das Dativobjekt: „${m.expected}“ statt „${m.pronoun}“.`,
            en: `After “${m.verb}” the personal pronoun is the dative object: “${m.expected}” instead of “${m.pronoun}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0031': {
    kurz: { de: 'Hier steht der Akkusativ.', en: 'The accusative is needed here.' },
    waehle: (m) =>
      m && m.pronoun && m.expected
        ? {
            id: 'OG-TPL-KASUS-0031-A',
            de: `„${m.verb}“ verlangt das Akkusativobjekt: „${m.expected}“ statt „${m.pronoun}“.`,
            en: `“${m.verb}” takes an accusative object: “${m.expected}” instead of “${m.pronoun}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0032': {
    kurz: { de: 'Bei Uhrzeiten steht „um“.', en: 'Clock times take “um”.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0032-A',
            de: `Bei einer Uhrzeit steht „um“: „${m.expected}“ statt „${m.word}“.`,
            en: `A clock time takes “um”: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0027': {
    kurz: { de: 'Gemeint ist „würde“.', en: '“würde” is meant.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0027-A',
            de: `Mit Infinitiv am Satzende steht der Konjunktiv II: „${m.expected}“ statt „${m.verb}“.`,
            en: `With an infinitive at the end the subjunctive is needed: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0028': {
    kurz: { de: 'Bei „um“ fehlt „zu“.', en: '“zu” is missing after “um”.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0028-A',
            de: `Bei „um …“ steht der Infinitiv mit „zu“: „${m.expected}“.`,
            en: `After “um …” the infinitive takes “zu”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0033': {
    kurz: { de: 'Hier steht der Dativ.', en: 'The dative is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0033-A',
            de: `Nach „geht es“ steht der Dativ: „${m.expected}“ statt „${m.word}“.`,
            en: `After “geht es” the dative is needed: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0034': {
    kurz: { de: 'Hier steht der Dativ.', en: 'The dative is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0034-A',
            de: `Der Erlebende steht im Dativ: „${m.expected}“ statt „${m.word}“.`,
            en: `The experiencer takes the dative: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0035': {
    kurz: { de: 'Hier steht der Dativ.', en: 'The dative is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected && m.adjective
        ? {
            id: 'OG-TPL-KASUS-0035-A',
            de: `„${m.adjective}“ verlangt den Dativ: „${m.expected}“ statt „${m.word}“.`,
            en: `“${m.adjective}” takes the dative: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0036': {
    kurz: { de: 'Hier steht der Akkusativ.', en: 'The accusative is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0036-A',
            de: `Nach „es gibt“ steht der Akkusativ: „${m.expected}“ statt „${m.word}“.`,
            en: `After “es gibt” the accusative is needed: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0037': {
    kurz: { de: 'Hier steht der andere Kasus.', en: 'The other case is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0037-A',
            de: `Hier steht „${m.expected}“ statt „${m.word}“.`,
            en: `Here “${m.expected}” is needed instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0029': {
    kurz: { de: 'Hier steht der Infinitiv.', en: 'The infinitive is needed here.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-VERB-0029-A',
            de: `Nach dem Modalverb steht der Infinitiv: „${m.expected}“ statt „${m.verb}“.`,
            en: `After the modal verb the infinitive is needed: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0032': {
    kurz: {
      de: 'Das Relativpronomen passt nicht zum Bezugswort.',
      en: 'The relative pronoun does not match its antecedent.',
    },
    waehle: (m) =>
      m && m.word && m.expected && m.noun
        ? {
            id: 'OG-TPL-KONGRUENZ-0032-A',
            de: `Das Relativpronomen richtet sich nach „${m.noun}“: „${m.expected}“ statt „${m.word}“.`,
            en: `The relative pronoun follows “${m.noun}”: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0033': {
    kurz: { de: 'Das Verb passt nicht zum Bezugswort.', en: 'The verb does not match the antecedent.' },
    waehle: (m) =>
      m && m.word && m.expected && m.noun
        ? {
            id: 'OG-TPL-KONGRUENZ-0033-A',
            de: `Das Verb richtet sich nach „${m.noun}“: „${m.expected}“ statt „${m.word}“.`,
            en: `The verb follows “${m.noun}”: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0038': {
    kurz: { de: 'Hier steht ein Pronominaladverb.', en: 'A pronominal adverb is used here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0038-A',
            de: `Bei Sachbezug steht „${m.expected}“ statt „${m.word}“.`,
            en: `With a thing as reference “${m.expected}” is used instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0039': {
    kurz: { de: 'Hier steht ein anderer Kasus.', en: 'Another case is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0039-A',
            de: `Als Objekt steht „${m.expected}“ statt „${m.word}“.`,
            en: `As an object “${m.expected}” is needed instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0050': {
    kurz: { de: 'Nach dem Komparativ steht „als“.', en: 'After a comparative “als” is used.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0050-A',
            de: `Nach einem Komparativ steht „als“: „${m.expected}“ statt „${m.word}“.`,
            en: `After a comparative “als” is used: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0051': {
    kurz: { de: 'Das zweite Glied der Paarung ist falsch.', en: 'The second part of the pair is wrong.' },
    waehle: (m) =>
      m && m.word && m.expected && m.first
        ? {
            id: 'OG-TPL-KONTEXT-0051-A',
            de: `Zu „${m.first}“ gehört „${m.expected}“ statt „${m.word}“.`,
            en: `The partner of “${m.first}” is “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0052': {
    kurz: { de: 'Der Komparativ steht ohne „mehr“.', en: 'The comparative stands without “mehr”.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0052-A',
            de: `Der Komparativ steht ohne „${m.word}“: „${m.expected}“.`,
            en: `The comparative stands without “${m.word}”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0053': {
    kurz: { de: 'Zwei Verneinungen hintereinander.', en: 'Two negations in a row.' },
    waehle: (m) =>
      m && m.word && m.expected && m.first
        ? {
            id: 'OG-TPL-KONTEXT-0053-A',
            de: `Zwei Verneinungen („${m.first} ${m.word}“) heben sich auf; vielleicht „${m.expected}“.`,
            en: `Two negations (“${m.first} ${m.word}”) cancel each other; perhaps “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0054': {
    kurz: { de: 'Hier steht „als“.', en: '“als” is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0054-A',
            de: `Bei einmaligem Geschehen in der Vergangenheit steht „${m.expected}“ statt „${m.word}“.`,
            en: `For a single past event “${m.expected}” is used instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0034': {
    kurz: { de: 'Hier steht der andere Genitiv.', en: 'The other genitive is needed.' },
    waehle: (m) =>
      m && m.word && m.expected && m.noun
        ? {
            id: 'OG-TPL-KONGRUENZ-0034-A',
            de: `Nach „${m.noun}“ steht „${m.expected}“ statt „${m.word}“.`,
            en: `After “${m.noun}” “${m.expected}” is needed instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0035': {
    kurz: {
      de: 'Der Kasus des Relativpronomens passt nicht zum Verb.',
      en: 'The case of the relative pronoun does not fit the verb.',
    },
    waehle: (m) =>
      m && m.word && m.expected && m.verb
        ? {
            id: 'OG-TPL-KONGRUENZ-0035-A',
            de: `Zu „${m.verb}“ passt „${m.expected}“ statt „${m.word}“.`,
            en: `With “${m.verb}” “${m.expected}” fits instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0036': {
    kurz: { de: 'Hier steht „was“.', en: '“was” is needed here.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0036-A',
            de: `Nach „${m.antecedent}“ steht „${m.expected}“ statt „${m.word}“.`,
            en: `After “${m.antecedent}” “${m.expected}” is used instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0037': {
    kurz: { de: 'Zu „man“ gehört der Singular.', en: '“man” takes the singular.' },
    waehle: (m) =>
      m && m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0037-A',
            de: `Zu „man“ gehört „${m.expected}“.`,
            en: `With “man” “${m.expected}” is needed.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0055': {
    kurz: { de: 'Gemeint ist „dann“.', en: '“dann” is meant.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0055-A',
            de: `Mit dem Verb an erster Stelle ist „${m.expected}“ gemeint statt „${m.word}“.`,
            en: `With the verb first, “${m.expected}” is meant instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0030': {
    kurz: { de: 'Die Partikel gehört ans Satzende.', en: 'The particle belongs at the end.' },
    waehle: (m) =>
      m && m.particle && m.expected
        ? {
            id: 'OG-TPL-VERB-0030-A',
            de: `Die Partikel „${m.particle}“ steht am Satzende: „${m.expected}“.`,
            en: `The particle “${m.particle}” goes at the end: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P19A END
  // RK24-P6 (ZEICHEN-0046 bis 0048): Erklärungsvorlagen für die neuen Regeln.
  'OG-DE-ZEICHEN-0046': {
    kurz: {
      de: 'Der Einschub mit Gedankenstrich hat keinen Schlussstrich.',
      en: 'The dash-bracketed insertion has no closing dash.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0046-A',
            de: 'Ein Einschub mit Gedankenstrich wird vor dem nächsten finiten Verb mit einem zweiten Gedankenstrich geschlossen.',
            en: 'A dash-bracketed insertion is closed with a second dash before the next finite verb.',
          }
        : null,
  },
  'OG-DE-ZEICHEN-0047': {
    kurz: {
      de: 'Hinter der Maßeinheit steht ein überflüssiger Punkt.',
      en: 'The unit of measurement is followed by a superfluous full stop.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0047-A',
            de: 'Eine Maßeinheit steht ohne Punkt, wenn der Satz danach mit einem Kleinwort weitergeht.',
            en: 'A unit of measurement takes no full stop when the sentence continues with a lowercase word.',
          }
        : null,
  },
  'OG-DE-ZEICHEN-0048': {
    kurz: {
      de: 'Nach der Interjektion am Satzanfang fehlt ein Komma.',
      en: 'A comma is missing after the sentence-initial interjection.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0048-A',
            de: 'Nach einer Interjektion oder einem Antwortpartikel am Satzanfang steht ein Komma, wenn danach ein Teilsatz folgt.',
            en: 'A comma follows a sentence-initial interjection or response particle when a clause follows.',
          }
        : null,
  },
  // >>> P1RED BEGIN (RK24-Pilot P1, direkte Rede und Anrede)
  'OG-DE-KOMMA-0050': {
    kurz: {
      de: 'Das Fragezeichen gehört vor das schließende Anführungszeichen.',
      en: 'The question mark belongs before the closing quotation mark.',
    },
    waehle: (m) =>
      m && m.structure === 'zeichen-hinter-anfuehrung' && m.expected
        ? {
            id: 'OG-TPL-KOMMA-0050-B',
            de: `Das Zeichen „${m.anchor}“ gehört vor das schließende Anführungszeichen: „${m.expected}“.`,
            en: `The mark “${m.anchor}” belongs before the closing quotation mark: “${m.expected}”.`,
          }
        : m && m.verb
          ? {
              id: 'OG-TPL-KOMMA-0050-A',
              de: `Die Äußerung vor „${m.verb}“ ist eine Frage: Das Fragezeichen gehört vor das schließende Anführungszeichen.`,
              en: `The utterance before “${m.verb}” is a question: the question mark belongs before the closing quotation mark.`,
            }
          : null,
  },
  'OG-DE-KOMMA-0051': {
    kurz: { de: 'Die Anführungszeichen passen nicht zusammen.', en: 'The quotation marks do not match.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KOMMA-0051-A',
            de: `Das schließende Zeichen „${m.anchor}“ passt nicht zum öffnenden Zeichen; zusammen gehört „${m.expected}“.`,
            en: `The closing mark “${m.anchor}” does not match the opening mark; the matching mark is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0006': {
    kurz: { de: 'Das Reflexivpronomen „sich“ bleibt klein.', en: 'The reflexive pronoun “sich” stays lowercase.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-GROSS-0006-A',
            de: `Das Reflexivpronomen wird auch in der Höflichkeitsform kleingeschrieben: „${m.expected}“.`,
            en: `The reflexive pronoun is written in lowercase even in the polite form: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0056': {
    kurz: { de: 'Die Anredeform wird großgeschrieben.', en: 'The form of address is capitalised.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0056-A',
            de: `Die Anredeform „${m.anchor}“ gehört zur Höflichkeitsform und wird großgeschrieben: „${m.expected}“.`,
            en: `The form of address “${m.anchor}” belongs to the polite form and is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONTEXT-0057': {
    kurz: { de: 'Zu „Sie“ gehört die dritte Person Plural.', en: '“Sie” takes the third person plural.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KONTEXT-0057-A',
            de: `Zur Anrede „${m.anchor}“ gehört die Verbform der dritten Person Plural: „${m.expected}“ statt „${m.verb}“.`,
            en: `The form of address “${m.anchor}” takes the third person plural: “${m.expected}” instead of “${m.verb}”.`,
          }
        : null,
  },
  // >>> P1RED END
  // >>> P4KAS BEGIN (RK24-P4)
  'OG-DE-KASUS-0040': {
    kurz: { de: 'Das Subjekt steht im Nominativ.', en: 'The subject takes the nominative.' },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-KASUS-0040-A',
            de: `Das Subjekt steht im Nominativ: „${m.expected}“ statt „${m.word}“.`,
            en: `The subject takes the nominative: “${m.expected}” instead of “${m.word}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0041': {
    kurz: { de: 'Das Verb verlangt den Genitiv.', en: 'The verb takes the genitive.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KASUS-0041-A',
            de: `„${m.verb}“ verlangt den Genitiv: „${m.expected}“.`,
            en: `“${m.verb}” takes the genitive: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0042': {
    kurz: { de: 'Die Apposition steht im Kasus des Bezugswortes.', en: 'The apposition agrees in case with its head.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0042-A',
            de: `Die Apposition steht im Kasus des Bezugswortes: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The apposition agrees in case with its head: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0043': {
    kurz: { de: 'Die Person steht im Dativ.', en: 'The person takes the dative.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0043-A',
            de: `Die Person steht im Dativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `The person takes the dative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0044': {
    kurz: { de: 'Das Objekt steht im Akkusativ.', en: 'The object takes the accusative.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-KASUS-0044-A',
            de: `Das Objekt von „${m.verb}“ steht im Akkusativ: „${m.expected}“.`,
            en: `The object of “${m.verb}” takes the accusative: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0045': {
    kurz: { de: 'Die Mengenangabe verlangt eine andere Form.', en: 'The quantity expression needs another form.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0045-A',
            de: `In der Mengenangabe ist „${m.expected}“ gemeint statt „${m.anchor}“.`,
            en: `In the quantity expression “${m.expected}” is meant instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0038': {
    kurz: {
      de: 'Das Verb stimmt mit dem Kopf des Subjekts überein.',
      en: 'The verb agrees with the head of the subject.',
    },
    waehle: (m) =>
      m && m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0038-A',
            de: `Zum Subjekt „${m.subject}“ gehört „${m.expected}“.`,
            en: `The subject “${m.subject}” takes “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0039': {
    kurz: { de: 'Zwei verbundene Subjekte verlangen den Plural.', en: 'Two coordinated subjects take the plural.' },
    waehle: (m) =>
      m && m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0039-A',
            de: `Zum Subjekt „${m.subject}“ gehört „${m.expected}“.`,
            en: `The subject “${m.subject}” takes “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0040': {
    kurz: { de: 'Das Verb stimmt mit dem Pronomen überein.', en: 'The verb agrees with the pronoun.' },
    waehle: (m) =>
      m && m.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0040-A',
            de: `Zu „${m.subject}“ gehört „${m.expected}“.`,
            en: `“${m.subject}” takes “${m.expected}”.`,
          }
        : null,
  },
  // >>> P4KAS END
  // >>> P13SUBST BEGIN (Paket 13 SUBST; Vorlagen je Regel, append-only)
  'OG-DE-ORTHO-0060': {
    kurz: {
      de: 'Ein Infinitiv nach Artikel oder Possessiv ist hier ein Nomen und wird großgeschrieben.',
      en: 'An infinitive after an article or possessive is a noun here and takes a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0060-A',
            de: `Nach Artikel oder Possessiv steht ein Nomen: „${m.expected}“.`,
            en: `After an article or possessive a noun stands: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0010': {
    kurz: { de: 'Eine Farbe als Nomen wird großgeschrieben.', en: 'A colour used as a noun takes a capital letter.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0010-A',
            de: `Eine Farbe als Nomen wird großgeschrieben: „${m.expected}“.`,
            en: `A colour used as a noun takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0011': {
    kurz: {
      de: 'Eine Sprachbezeichnung als Nomen wird großgeschrieben.',
      en: 'A language name used as a noun takes a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0011-A',
            de: `Eine Sprachbezeichnung als Nomen wird großgeschrieben: „${m.expected}“.`,
            en: `A language name used as a noun takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0012': {
    kurz: {
      de: 'Ein Zahlwort als Nomen wird großgeschrieben.',
      en: 'A number word used as a noun takes a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0012-A',
            de: `Ein Zahlwort als Nomen wird großgeschrieben: „${m.expected}“.`,
            en: `A number word used as a noun takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0013': {
    kurz: {
      de: 'Ein festes Adverb wird nach dem Artikel als Nomen großgeschrieben.',
      en: 'A fixed adverb after an article is written as a noun with a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0013-A',
            de: `Nach dem Artikel steht die Nominalform: „${m.expected}“.`,
            en: `After the article the nominal form stands: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0014': {
    kurz: {
      de: 'Eine nominalisierte mehrteilige Wendung wird mit Bindestrichen geschrieben.',
      en: 'A nominalised multi-part expression is written with hyphens.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0014-A',
            de: `Die nominalisierte Wendung wird mit Bindestrich geschrieben: „${m.expected}“.`,
            en: `The nominalised expression is written with hyphens: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0015': {
    kurz: {
      de: 'Ein substantiviertes Adjektiv nach einem Determinierer wird großgeschrieben.',
      en: 'An adjective used as a noun after a determiner takes a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0015-A',
            de: `Ein substantiviertes Adjektiv wird großgeschrieben: „${m.expected}“.`,
            en: `An adjective used as a noun takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0016': {
    kurz: {
      de: 'Ein Adjektiv, das das Verb näher bestimmt, wird kleingeschrieben.',
      en: 'An adjective that qualifies the verb is written with a lowercase letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0016-A',
            de: `Ein Adjektiv, das das Verb näher bestimmt (Wie?), wird kleingeschrieben: „${m.expected}“.`,
            en: `An adjective that qualifies the verb (how?) is written in lowercase: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P13SUBST END
  // >>> P11GROSS BEGIN (RK24-P5-P11 GROSS-NAMEN): Erklärungsvorlagen für OG-DE-GROSS-0020 bis -0023. Ohne Vorlage verwirft der Provider den Befund.
  'OG-DE-GROSS-0020': {
    kurz: {
      de: 'Ein Possessivpronomen der Anrede wird vor einem Anredetitel großgeschrieben.',
      en: 'A possessive pronoun of address takes a capital letter before a title of address.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0020-A',
            de: `Das Possessivpronomen der Anrede wird großgeschrieben: „${m.expected}“.`,
            en: `The possessive pronoun of address takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0021': {
    kurz: {
      de: 'Ein Farbadjektiv als Attribut nach einem unbestimmten Artikel wird kleingeschrieben.',
      en: 'A colour adjective used as an attribute after an indefinite article is written in lower case.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0021-A',
            de: `Das Farbadjektiv wird kleingeschrieben: „${m.expected}“.`,
            en: `The colour adjective is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0022': {
    kurz: {
      de: 'Das Adjektiv einer festen Fügung wird kleingeschrieben.',
      en: 'The adjective of a fixed expression is written in lower case.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0022-A',
            de: `Das Adjektiv der festen Fügung wird kleingeschrieben: „${m.expected}“.`,
            en: `The adjective of the fixed expression is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-GROSS-0023': {
    kurz: {
      de: 'Das Adjektiv eines Eigennamens wird großgeschrieben.',
      en: 'The adjective of a proper name takes a capital letter.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0023-A',
            de: `Das Adjektiv des Eigennamens wird großgeschrieben: „${m.expected}“.`,
            en: `The adjective of the proper name takes a capital letter: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P11GROSS END
  // >>> P12WORT BEGIN (RK24-P12 WORTBILDUNG): Erklärungsvorlagen für OG-DE-ORTHO-0080 bis -0085 (provider.mjs verwirft Befunde ohne Vorlage).
  'OG-DE-ORTHO-0080': {
    kurz: {
      de: 'Eine Ziffer und das Zähladverb „mal“ werden mit Bindestrich geschrieben.',
      en: 'A digit and the adverb “mal” are joined with a hyphen.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0080-A',
            de: `Ziffer und „mal“ werden mit Bindestrich geschrieben: „${m.expected}“.`,
            en: `A digit and “mal” are joined with a hyphen: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0081': {
    kurz: {
      de: 'Ein Einzelbuchstabe und das folgende Substantiv werden mit Bindestrich geschrieben.',
      en: 'A single letter and the following noun are joined with a hyphen.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0081-A',
            de: `Einzelbuchstabe und Substantiv werden mit Bindestrich geschrieben: „${m.expected}“.`,
            en: `A single letter and a noun are joined with a hyphen: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0082': {
    kurz: {
      de: 'Mehrteilige Eigennamen vor einem Straßen- oder Institutionsnomen werden mit Bindestrichen geschrieben.',
      en: 'Multi-part proper names before a street or institution noun are joined with hyphens.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0082-A',
            de: `Die Eigennamen werden mit Bindestrichen geschrieben: „${m.expected}“.`,
            en: `The proper names are joined with hyphens: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0083': {
    kurz: {
      de: 'Eine durchgekoppelte Wortgruppe als Bestimmungswort wird mit Bindestrichen geschrieben.',
      en: 'A coupled multi-word expression used as a modifier is written with hyphens.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0083-A',
            de: `Die durchgekoppelte Wortgruppe wird mit Bindestrichen geschrieben: „${m.expected}“.`,
            en: `The coupled expression is written with hyphens: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0084': {
    kurz: {
      de: 'Feste Adverbien und Pronominaladverbien werden zusammengeschrieben.',
      en: 'Fixed adverbs and pronominal adverbs are written as one word.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0084-A',
            de: `Das Adverb wird zusammengeschrieben: „${m.expected}“.`,
            en: `The adverb is written as one word: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0085': {
    kurz: {
      de: 'Diese Verbindung wird im Infinitiv zusammengeschrieben.',
      en: 'This verb combination is written as one word in the infinitive.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0085-A',
            de: `Die Verbindung wird im Infinitiv zusammengeschrieben: „${m.expected}“.`,
            en: `The verb combination is written as one word in the infinitive: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P12WORT END
  // >>> P14FLEX BEGIN (RK24-P14 FLEX): Erklärungsvorlagen für OG-DE-KONGRUENZ-0050 und -0051 (provider.mjs verwirft Befunde ohne Vorlage).
  'OG-DE-KONGRUENZ-0050': {
    kurz: { de: 'Superlativ und Komparativ mit falscher Form.', en: 'Superlative and comparative with a wrong form.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0050-A',
            de: `Die Steigerungsform lautet hier „${m.expected}“, nicht „${m.anchor}“ (nach „am“ steht der Superlativ auf -en, vor „als“ der Komparativ).`,
            en: `The comparison form here is “${m.expected}”, not “${m.anchor}” (after “am” the superlative ends in -en, before “als” the comparative).`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0051': {
    kurz: {
      de: 'Unregelmäßige Steigerung: falsche Form statt besser, mehr, lieber oder besten.',
      en: 'Irregular comparison: a wrong form instead of besser, mehr, lieber or besten.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0051-A',
            de: `Die unregelmäßige Steigerung verlangt „${m.expected}“ statt „${m.anchor}“.`,
            en: `The irregular comparison requires “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  // >>> P14FLEX END
  // >>> P10 RK-DATIV BEGIN (RK24-P10): Erklärungsvorlagen für KASUS-0050 bis -0053.
  'OG-DE-KASUS-0050': {
    kurz: { de: 'Der Imperativ dieses Verbs verlangt den Dativ.', en: 'The imperative of this verb takes the dative.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0050-A',
            de: `Zu diesem Verb steht im Imperativ der Dativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This verb takes the dative in the imperative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0051': {
    kurz: { de: 'Im Perfekt verlangt dieses Verb den Dativ.', en: 'In the perfect tense this verb takes the dative.' },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0051-A',
            de: `Zu diesem Verb steht der Dativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This verb takes the dative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0052': {
    kurz: {
      de: 'Im Nebensatz verlangt dieses Verb den Dativ.',
      en: 'In a subordinate clause this verb takes the dative.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-KASUS-0052-A',
            de: `Zu diesem Verb steht der Dativ: „${m.expected}“ statt „${m.anchor}“.`,
            en: `This verb takes the dative: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0053': {
    kurz: {
      de: 'Richtung: nach dieser Präposition steht der Akkusativ.',
      en: 'Direction: this preposition takes the accusative.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected && m.conjunction
        ? {
            id: 'OG-TPL-KASUS-0053-A',
            de: `Hier zeigt das Verb eine Richtung: „${m.conjunction} ${m.expected}“ statt „${m.conjunction} ${m.anchor}“ (Ziel, Akkusativ).`,
            en: `This verb indicates a direction: “${m.conjunction} ${m.expected}” instead of “${m.conjunction} ${m.anchor}” (goal, accusative).`,
          }
        : null,
  },
  // >>> P10 RK-DATIV END
  // >>> RK24P18 BEGIN (RK24-P18 PRONOMEN): Erklärungsvorlagen für OG-DE-KASUS-0054 bis -0057
  'OG-DE-KASUS-0054': {
    kurz: { de: 'Zu diesem Verb gehört das Reflexivpronomen.', en: 'This verb needs a reflexive pronoun.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KASUS-0054-A',
            de: `Zu „${m.verb}“ gehört das Reflexivpronomen: „${m.expected}“.`,
            en: `“${m.verb}” needs a reflexive pronoun: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0055': {
    kurz: {
      de: 'Nach diesem Verb steht das Reflexivpronomen sich.',
      en: 'This verb takes the reflexive pronoun sich.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KASUS-0055-A',
            de: `Nach „${m.verb}“ steht das Reflexivpronomen: „${m.expected}“ statt „${m.anchor}“.`,
            en: `After “${m.verb}” comes the reflexive pronoun: “${m.expected}” instead of “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0056': {
    kurz: {
      de: 'Das Demonstrativpronomen steht im falschen Kasus.',
      en: 'The demonstrative pronoun is in the wrong case.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KASUS-0056-A',
            de: `Nach „${m.conjunction}“ passt „${m.anchor}“ im Kasus nicht: z. B. „${m.expected}“.`,
            en: `After “${m.conjunction}” the form “${m.anchor}” has the wrong case: e.g. “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0057': {
    kurz: { de: 'Bei „es gibt“ fehlt das es.', en: 'The placeholder es is missing in “es gibt”.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KASUS-0057-A',
            de: `Bei „gibt“ fehlt das Platzhalter-es: „${m.expected}“.`,
            en: `The placeholder es is missing: “${m.expected}”.`,
          }
        : null,
  },
  // >>> RK24P18 END
  // >>> RK24P17 BEGIN (RK24-P17 SATZBAU): Erklärungsvorlagen für OG-DE-STELLUNG-0020/-0021, OG-DE-VERB-0070 bis -0074, OG-DE-KASUS-0060.
  'OG-DE-STELLUNG-0020': {
    kurz: {
      de: 'Im Aussagesatz steht das finite Verb an zweiter Stelle, vor dem Subjekt.',
      en: 'In a main clause the finite verb comes second, before the subject.',
    },
    waehle: (m) =>
      m && m.verb && m.subject && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0020-A',
            de: `Das finite Verb steht an zweiter Stelle: „${m.expected}“.`,
            en: `The finite verb comes second: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0021': {
    kurz: {
      de: 'Das Adverb steht nach dem finiten Verb, nicht vor ihm.',
      en: 'The adverb follows the finite verb rather than preceding it.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0021-A',
            de: `Das finite Verb steht an zweiter Stelle: „${m.expected}“.`,
            en: `The finite verb comes second: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0070': {
    kurz: {
      de: 'Im Hauptsatz steht die Verbpartikel am Ende, getrennt vom Verb.',
      en: 'In a main clause the separable prefix goes to the end, apart from the verb.',
    },
    waehle: (m) =>
      m && m.particle && m.expected
        ? {
            id: 'OG-TPL-VERB-0070-A',
            de: `Im Hauptsatz wird das Verb getrennt: „${m.expected}“ … „${m.particle}“ am Ende.`,
            en: `In a main clause the verb is split: “${m.expected}” … “${m.particle}” at the end.`,
          }
        : null,
  },
  'OG-DE-VERB-0071': {
    kurz: {
      de: 'Nach einem Modalverb steht der Infinitiv ohne „zu“.',
      en: 'After a modal verb the infinitive has no “zu”.',
    },
    waehle: (m) =>
      m && m.verb && m.verb2
        ? {
            id: 'OG-TPL-VERB-0071-A',
            de: `Nach „${m.verb}“ steht der Infinitiv ohne „zu“: „${m.verb2}“.`,
            en: `After “${m.verb}” the infinitive takes no “zu”: “${m.verb2}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0072': {
    kurz: {
      de: 'Nach „wird“ steht der Infinitiv, nicht die finite Form.',
      en: 'After “wird” the infinitive is required, not the finite form.',
    },
    waehle: (m) =>
      m && m.verb && m.verb2 && m.expected
        ? {
            id: 'OG-TPL-VERB-0072-A',
            de: `Nach „${m.verb}“ steht der Infinitiv „${m.expected}“ statt „${m.verb2}“.`,
            en: `After “${m.verb}” the infinitive “${m.expected}” is required instead of “${m.verb2}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0060': {
    kurz: {
      de: 'Das Subjekt des Vorgangspassivs steht im Nominativ.',
      en: 'The subject of the passive is in the nominative.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KASUS-0060-A',
            de: `Das Subjekt des Passivs steht im Nominativ: „${m.expected}“.`,
            en: `The subject of a passive sentence is in the nominative: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0073': {
    kurz: {
      de: 'Nach „wurde“ fehlt wahrscheinlich das Partizip II.',
      en: 'A past participle is probably missing after “wurde”.',
    },
    waehle: (m) =>
      m && m.verb && m.verb2
        ? {
            id: 'OG-TPL-VERB-0073-A',
            de: `Nach „${m.verb}“ steht im Passiv das Partizip II statt „${m.verb2}“ (oder es ist „würde“ gemeint).`,
            en: `In the passive “${m.verb}” takes a past participle rather than “${m.verb2}” (or “würde” is meant).`,
          }
        : null,
  },
  'OG-DE-VERB-0074': {
    kurz: {
      de: 'Nach „ist“ oder „war“ fehlt wahrscheinlich das Partizip II.',
      en: 'A past participle is probably missing after “ist” or “war”.',
    },
    waehle: (m) =>
      m && m.verb && m.verb2
        ? {
            id: 'OG-TPL-VERB-0074-A',
            de: `Nach „${m.verb}“ steht im Zustandspassiv das Partizip II statt „${m.verb2}“.`,
            en: `In the stative passive “${m.verb}” takes a past participle rather than “${m.verb2}”.`,
          }
        : null,
  },
  // >>> RK24P17 END
  // >>> RK24REST BEGIN (RK24-REST Stufe B; append-only)
  'OG-DE-KONGRUENZ-0061': {
    kurz: { de: 'Das Adjektiv steht hier ohne Endung.', en: 'The adjective takes no ending here.' },
    waehle: (m) =>
      m && m.adjective && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0061-A',
            de: `Nach „${m.verb ?? 'sein'}“ steht das Adjektiv ohne Endung: „${m.expected}“ statt „${m.adjective}“.`,
            en: `After “${m.verb ?? 'be'}” the adjective takes no ending: “${m.expected}” instead of “${m.adjective}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0091': {
    kurz: { de: 'Hier gehören Bindestriche hin.', en: 'Hyphens belong here.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0091-A',
            de: `Eine Reihe aus Ziffer und Nomen vor einem Nomen wird mit Bindestrichen geschrieben: „${m.expected}“.`,
            en: `A number plus noun before a noun is joined with hyphens: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-ORTHO-0092': {
    kurz: { de: 'Hier gehört ein Bindestrich hin.', en: 'A hyphen belongs here.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0092-A',
            de: `Ein Bindestrichwort wird mit dem folgenden Nomen durchgekoppelt: „${m.expected}“.`,
            en: `A hyphenated word is joined to the following noun with a hyphen: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0096': {
    kurz: { de: 'Hier fehlt ein Komma.', en: 'A comma is missing here.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0096-A',
            de: `Nach „${m.anchor}“ steht ein Komma, weil ein neuer Satz folgt.`,
            en: `A comma follows “${m.anchor}” because a new sentence begins.`,
          }
        : null,
  },
  'OG-DE-VERB-0075': {
    kurz: {
      de: 'Hier stehen „Wenn“ und die Verberststellung zugleich.',
      en: '“Wenn” and verb-first order occur together here.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-VERB-0075-A',
            de: `Entweder „Wenn“ mit dem Verb am Ende oder die Verberststellung ohne „Wenn“: „${m.expected}“.`,
            en: `Either “wenn” with the verb at the end, or verb-first without “wenn”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0061': {
    kurz: { de: 'Dem Nomen fehlt hier die Endung -n.', en: 'The noun lacks the ending -n here.' },
    waehle: (m) =>
      m && m.noun && m.expected
        ? {
            id: 'OG-TPL-KASUS-0061-A',
            de: `„${m.noun}“ gehört zu den schwachen Maskulina und hat nach „${m.determiner ?? 'dem'}“ die Endung -n: „${m.expected}“.`,
            en: `“${m.noun}” is a weak masculine noun and takes -n after “${m.determiner ?? 'dem'}”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-VERB-0076': {
    kurz: {
      de: 'Nach „werden“ fehlt hier der Infinitiv oder das Hilfsverb.',
      en: 'After “werden” an infinitive or an auxiliary is missing here.',
    },
    waehle: (m) =>
      m && m.verb2 && m.expected
        ? m.expected === 'sein'
          ? {
              id: 'OG-TPL-VERB-0076-B',
              de: `Das Futur II von „${m.verb2}“ wird mit „sein“ gebildet.`,
              en: `The future perfect of “${m.verb2}” is formed with “sein”.`,
            }
          : {
              id: 'OG-TPL-VERB-0076-A',
              de: `Nach „${m.verb ?? 'werden'}“ steht der Infinitiv („${m.expected}“) oder das Partizip mit „haben“ statt „${m.verb2}“ allein.`,
              en: `After “${m.verb ?? 'werden'}” the infinitive (“${m.expected}”) or the participle with “haben” is required instead of “${m.verb2}” alone.`,
            }
        : null,
  },
  // >>> RK24REST END
  // >>> NAMEN BEGIN (Paket NAMEN Stufe B; append-only)
  'OG-DE-GROSS-0024': {
    kurz: {
      de: 'Der Beiname gehört zum Namen und wird großgeschrieben.',
      en: 'The epithet is part of the name and is capitalised.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-GROSS-0024-A',
            de: `Ein Beiname hinter einem Personennamen wird großgeschrieben: „${m.expected}“.`,
            en: `An epithet after a personal name is capitalised: “${m.expected}”.`,
          }
        : null,
  },
  // >>> NAMEN END
  // >>> GRAMMATIK-LUECKEN BEGIN (stage B)
  'OG-DE-KASUS-0062': {
    kurz: { de: 'Hier steht der Dativ des Reflexivpronomens.', en: 'Use the dative reflexive pronoun here.' },
    waehle: (m) =>
      m && m.expected && m.verb
        ? {
            id: 'OG-TPL-KASUS-0062-A',
            de: `Bei „${m.verb}“ mit Akkusativobjekt steht das Reflexivpronomen im Dativ: „${m.expected}“.`,
            en: `With “${m.verb}” and an accusative object the reflexive pronoun is dative: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0063': {
    kurz: {
      de: 'Dieses Verb steht nur mit dem Akkusativ des Reflexivpronomens.',
      en: 'This verb takes the accusative reflexive pronoun only.',
    },
    waehle: (m) =>
      m && m.expected && m.verb
        ? {
            id: 'OG-TPL-KASUS-0063-A',
            de: `„${m.verb}“ steht nur mit dem Akkusativ des Reflexivpronomens: „${m.expected}“.`,
            en: `“${m.verb}” takes the accusative reflexive pronoun only: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0064': {
    kurz: { de: 'Das Reflexivpronomen muss zum Subjekt passen.', en: 'The reflexive pronoun must match the subject.' },
    waehle: (m) =>
      m && m.expected && m.verb
        ? {
            id: 'OG-TPL-KASUS-0064-A',
            de: `Zum Subjekt von „${m.verb}“ gehört das Reflexivpronomen „${m.expected}“.`,
            en: `The subject of “${m.verb}” takes the reflexive pronoun “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KASUS-0065': {
    kurz: { de: 'Dieses Pronomen steht im falschen Kasus.', en: 'This pronoun is in the wrong case.' },
    waehle: (m) =>
      m && m.expected && m.conjunction
        ? {
            id: 'OG-TPL-KASUS-0065-A',
            de: `„${m.conjunction}“ verlangt hier die Form „${m.expected}“.`,
            en: `“${m.conjunction}” requires the form “${m.expected}” here.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0062': {
    kurz: { de: 'Nach diesem Pronomen steht das Adjektiv auf -es.', en: 'The adjective takes -es after this pronoun.' },
    waehle: (m) =>
      m && m.expected && m.pronoun
        ? {
            id: 'OG-TPL-KONGRUENZ-0062-A',
            de: `Nach „${m.pronoun}“ steht das substantivierte Adjektiv mit der Endung -es: „${m.expected}“.`,
            en: `After “${m.pronoun}” the nominalised adjective ends in -es: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0063': {
    kurz: {
      de: 'Das Relativpronomen passt nicht zum Bezugswort.',
      en: 'The relative pronoun does not fit the antecedent.',
    },
    waehle: (m) =>
      m && m.expected && m.noun
        ? {
            id: 'OG-TPL-KONGRUENZ-0063-A',
            de: `Zu „${m.noun}“ passt nach „${m.conjunction}“ das Relativpronomen „${m.expected}“.`,
            en: `After “${m.conjunction}” the relative pronoun for “${m.noun}” is “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0022': {
    kurz: {
      de: 'Im Hauptsatz steht das finite Verb an zweiter Stelle.',
      en: 'In a main clause the finite verb comes second.',
    },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0022-A',
            de: `Im Hauptsatz steht das finite Verb an zweiter Stelle: „${m.expected}“.`,
            en: `In a main clause the finite verb is in second position: “${m.expected}”.`,
          }
        : null,
  },
  // >>> GRAMMATIK-LUECKEN END
  // >>> AGREEMENT-DISTANCE BEGIN (KONGRUENZ-ABSTAND)
  'OG-DE-KONGRUENZ-0064': {
    kurz: {
      de: 'Das Verb richtet sich nach dem Subjekt, auch über einen Einschub hinweg.',
      en: 'The verb agrees with the subject, also across an inserted clause.',
    },
    waehle: (m) =>
      m?.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0064-A',
            de: `Zum Subjekt „${m.subject}“ gehört „${m.expected}“, auch nach dem Einschub.`,
            en: `The subject “${m.subject}” takes “${m.expected}”, also after the insertion.`,
          }
        : null,
  },
  'OG-DE-KONGRUENZ-0065': {
    kurz: {
      de: 'Das Verb richtet sich nach dem Kopf des Subjekts, nicht nach dem Attribut.',
      en: 'The verb agrees with the head of the subject, not with the attribute.',
    },
    waehle: (m) =>
      m?.subject && m.expected
        ? {
            id: 'OG-TPL-KONGRUENZ-0065-A',
            de: `Zum Subjekt „${m.subject}“ gehört „${m.expected}“, nicht die Form nach dem Attribut.`,
            en: `The subject “${m.subject}” takes “${m.expected}”, not the form of the attribute.`,
          }
        : null,
  },
  // >>> AGREEMENT-DISTANCE END
  // >>> QG2 BEGIN (Roman-Quercheck)
  'OG-DE-ZEICHEN-0049': {
    kurz: {
      de: 'Hier steht ein Apostroph, kein Anführungszeichen.',
      en: 'An apostrophe belongs here, not a quotation mark.',
    },
    waehle: (m) =>
      m && m.anchor && m.expected
        ? {
            id: 'OG-TPL-ZEICHEN-0049-A',
            de: `In „${m.anchor}“ steht ein Anführungszeichen, gemeint ist ein Apostroph: „${m.expected}“.`,
            en: `“${m.anchor}” contains a quotation mark, but an apostrophe is meant: “${m.expected}”.`,
          }
        : null,
  },
  // >>> QG2 END
  // >>> QG3 BEGIN (Roman-Quercheck)
  'OG-DE-ORTHO-0093': {
    kurz: {
      de: 'Der Infinitiv in der zu-Infinitivgruppe wird kleingeschrieben.',
      en: 'The infinitive in a zu-infinitive group is written in lower case.',
    },
    waehle: (m) =>
      m && m.word && m.expected
        ? {
            id: 'OG-TPL-ORTHO-0093-A',
            de: `In der zu-Infinitivgruppe ist „${m.word}“ ein Verb und wird kleingeschrieben: „${m.expected}“.`,
            en: `In a zu-infinitive group “${m.word}” is a verb and is written in lower case: “${m.expected}”.`,
          }
        : null,
  },
  // >>> QG3 END
  // >>> QG4 BEGIN (Roman-Quercheck)
  'OG-DE-KOMMA-0097': {
    kurz: {
      de: 'Das Komma gehört vor oder hinter die Partikel, je nach Bedeutung.',
      en: 'The comma belongs before or after the particle, depending on the meaning.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0097-A',
            de: `Gehört „${m.anchor}“ zum Nebensatz, steht das Komma davor: „…, ${m.anchor} ${m.conjunction} …“. Gehört es nach der Bedeutung zum Hauptsatz, ist das Komma danach richtig.`,
            en: `If “${m.anchor}” belongs to the subordinate clause, the comma goes before it: “…, ${m.anchor} ${m.conjunction} …”. If by meaning it belongs to the main clause, the comma after it is right.`,
          }
        : null,
  },
  // >>> QG4 END
  // >>> P3KOMMA BEGIN (RK24 P3 KOMMA-SATZ)
  'OG-DE-KOMMA-0060': {
    kurz: { de: 'Komma fehlt in der Reihung.', en: 'A comma is missing in the series.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0060-A',
            de: `In einer Reihung werden die Glieder durch Komma getrennt: „${m.anchor},“.`,
            en: `The items of a series are separated by commas: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0061': {
    kurz: { de: 'Vor „und“ steht hier kein Komma.', en: 'No comma belongs before “and” here.' },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0061-A',
            de: `Vor „${m.conjunction}“ steht kein Komma, weil nur zwei Glieder verbunden werden; das Komma nach „${m.anchor}“ entfällt.`,
            en: `No comma is used before “${m.conjunction}” when only two items are joined; the comma after “${m.anchor}” is dropped.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0062': {
    kurz: { de: 'Zwischen den beiden Sätzen fehlt ein Komma.', en: 'A comma is missing between the two clauses.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0062-A',
            de: `Zwei selbstständige Sätze ohne Konjunktion werden durch Komma getrennt: „${m.anchor},“.`,
            en: `Two independent clauses without a conjunction are separated by a comma: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0063': {
    kurz: { de: 'Nach dem Nebensatz fehlt ein Komma.', en: 'A comma is missing after the subordinate clause.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0063-A',
            de: `Der eingeschobene Nebensatz endet mit „${m.anchor}“; danach steht ein Komma: „${m.anchor},“.`,
            en: `The inserted subordinate clause ends with “${m.anchor}”; a comma follows: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0064': {
    kurz: { de: 'Vor dem Relativsatz fehlt ein Komma.', en: 'A comma is missing before the relative clause.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0064-A',
            de: `Vor dem Relativsatz („${m.pronoun ?? ''}“ …) fehlt ein Komma: „${m.anchor},“.`,
            en: `A comma is missing before the relative clause (“${m.pronoun ?? ''}” …): “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0065': {
    kurz: { de: 'Vor „aber“ fehlt ein Komma.', en: 'A comma is missing before “aber”.' },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0065-A',
            de: `Vor „${m.conjunction}“ steht ein Komma: „${m.anchor},“.`,
            en: `A comma belongs before “${m.conjunction}”: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0066': {
    kurz: { de: 'Nach dem Zusatz fehlt ein Komma.', en: 'A comma is missing after the apposition.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0066-A',
            de: `Der Zusatz steht zwischen zwei Kommas; es fehlt das Komma nach „${m.anchor}“.`,
            en: `The apposition is enclosed by two commas; the comma after “${m.anchor}” is missing.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0067': {
    kurz: { de: 'Nach der Anrede fehlt ein Komma.', en: 'A comma is missing after the form of address.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0067-A',
            de: `Die Anrede „${m.anchor}“ wird durch ein Komma abgetrennt: „${m.anchor},“.`,
            en: `The form of address “${m.anchor}” is set off by a comma: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0068': {
    kurz: { de: 'Hier passt kein Semikolon.', en: 'A semicolon does not fit here.' },
    waehle: (m) =>
      m && m.structure === 'frage'
        ? {
            id: 'OG-TPL-KOMMA-0068-B',
            de: 'Nach dem Semikolon folgt eine Frage; sie bildet einen eigenen Satz.',
            en: 'A question follows the semicolon; it forms a sentence of its own.',
          }
        : m && m.structure === 'praedikat-fortsetzung'
          ? {
              id: 'OG-TPL-KOMMA-0068-C',
              de: 'Das Prädikat wird mit „und“ fortgesetzt; ein Semikolon steht dort nicht.',
              en: 'The predicate continues with “and”; no semicolon belongs there.',
            }
          : m && m.expected
            ? {
                id: 'OG-TPL-KOMMA-0068-A',
                de: 'Vor einem Nebensatz steht ein Komma, kein Semikolon.',
                en: 'A comma, not a semicolon, precedes a subordinate clause.',
              }
            : null,
  },
  'OG-DE-KOMMA-0069': {
    kurz: { de: 'Hier fehlt ein Satzschlusszeichen.', en: 'A sentence-ending mark is missing here.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0069-A',
            de: `Bei „${m.subject ?? ''}“ beginnt ein neuer Satz; nach „${m.anchor}“ fehlt ein Punkt.`,
            en: `A new sentence begins at “${m.subject ?? ''}”; a full stop is missing after “${m.anchor}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0070': {
    kurz: { de: 'Der Fragesatz endet mit einem Fragezeichen.', en: 'The question ends with a question mark.' },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0070-A',
            de: `Der Satz mit „${m.anchor}“ am Anfang ist eine Frage und schließt mit einem Fragezeichen.`,
            en: `The sentence opening with “${m.anchor}” is a question and ends with a question mark.`,
          }
        : null,
  },
  // >>> P3KOMMA END
  // >>> P5NEBENSATZ BEGIN (RK24 P5 NEBENSATZ)
  'OG-DE-STELLUNG-0010': {
    kurz: {
      de: 'Im Nebensatz steht das finite Verb am Ende.',
      en: 'In the subordinate clause the finite verb comes last.',
    },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0010-A',
            de: `Im Nebensatz mit „${m.conjunction}“ steht das finite Verb „${m.verb}“ am Ende: „${m.expected}“.`,
            en: `In the subordinate clause with “${m.conjunction}” the finite verb “${m.verb}” comes last: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0011': {
    kurz: { de: 'Nach „denn“ steht das Verb an zweiter Stelle.', en: 'After “denn” the verb comes second.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0011-A',
            de: `„denn“ ordnet bei: das finite Verb „${m.verb}“ steht an zweiter Stelle: „${m.expected}“.`,
            en: `“denn” is coordinating: the finite verb “${m.verb}” comes second: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0012': {
    kurz: { de: 'Im indirekten Fragesatz steht das Verb am Ende.', en: 'In an indirect question the verb comes last.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0012-A',
            de: `Im indirekten Fragesatz („${m.conjunction}“ …) steht das finite Verb „${m.verb}“ am Ende: „${m.expected}“.`,
            en: `In an indirect question (“${m.conjunction}” …) the finite verb “${m.verb}” comes last: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0013': {
    kurz: { de: 'Der Gegensatz ist doppelt markiert.', en: 'The contrast is marked twice.' },
    waehle: (m) =>
      m && m.particle && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0013-A',
            de: `Nach „${m.conjunction}“ steht im Hauptsatz kein „${m.particle}“; der Hauptsatz beginnt mit dem Verb: „${m.expected}“.`,
            en: `After “${m.conjunction}” the main clause takes no “${m.particle}”; it starts with the verb: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0014': {
    kurz: {
      de: '„damit“ verlangt einen Nebensatz mit finitem Verb.',
      en: '“damit” needs a subordinate clause with a finite verb.',
    },
    waehle: (m) => {
      if (m?.roleResolution === 'ambiguous') {
        return {
          id: 'OG-TPL-STELLUNG-0014-AMBIGUOUS',
          de: '„damit … zu“ kann „mit dem/dadurch“ plus Infinitiv bedeuten oder einen unvollständigen Zwecksatz einleiten. Prüfe den Zusammenhang; eine eindeutige Korrektur ist hier nicht möglich.',
          en: '“damit … zu” may mean “with/by that” followed by an infinitive, or it may introduce an incomplete purpose clause. Check the context; no single correction is reliable here.',
          kurz: {
            de: 'Die Funktion von „damit“ ist hier unklar; prüfe den Zusammenhang.',
            en: 'The role of “damit” is unclear here; check the context.',
          },
        };
      }
      return m?.expected
        ? {
            id: 'OG-TPL-STELLUNG-0014-A',
            de: `Zwecksatz: „damit“ verlangt ein finites Verb, bei gleichem Subjekt „um … zu“: „${m.expected}“.`,
            en: `Purpose clause: “damit” needs a finite verb; with the same subject use “um … zu”: “${m.expected}”.`,
          }
        : null;
    },
  },
  'OG-DE-STELLUNG-0015': {
    kurz: { de: '„um“ leitet nur eine Infinitivgruppe ein.', en: '“um” only introduces an infinitive group.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0015-A',
            de: `„um“ leitet nur eine Infinitivgruppe mit „zu“ ein; ein Nebensatz mit eigenem Subjekt beginnt mit „${m.expected}“.`,
            en: `“um” only introduces an infinitive group with “zu”; a clause with its own subject starts with “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-STELLUNG-0016': {
    kurz: { de: 'In der Infinitivgruppe mit „um“ fehlt „zu“.', en: 'The infinitive group with “um” is missing “zu”.' },
    waehle: (m) =>
      m && m.verb && m.expected
        ? {
            id: 'OG-TPL-STELLUNG-0016-A',
            de: `In der Infinitivgruppe mit „${m.conjunction}“ steht „zu“ vor dem Modalverb „${m.verb}“: „${m.expected}“.`,
            en: `In the infinitive group with “${m.conjunction}” “zu” precedes the modal verb “${m.verb}”: “${m.expected}”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0080': {
    kurz: { de: 'Der Relativsatz steht zwischen zwei Kommas.', en: 'The relative clause is set off by two commas.' },
    waehle: (m) =>
      m && m.expected
        ? {
            id: 'OG-TPL-KOMMA-0080-A',
            de: `Der Relativsatz wird vorn und hinten durch Komma abgetrennt: „${m.expected}“.`,
            en: `The relative clause is set off by commas on both sides: “${m.expected}”.`,
          }
        : null,
  },
  // >>> P5NEBENSATZ END
  // >>> P7KOMMAINF BEGIN (RK24 P7 KOMMA-INF)
  'OG-DE-KOMMA-0090': {
    kurz: {
      de: 'Die Infinitivgruppe wird mit Komma abgetrennt.',
      en: 'The infinitive clause is separated by a comma.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0090-A',
            de: `Die Infinitivgruppe mit „${m.conjunction}“ und „${m.verb ?? ''}“ wird durch ein Komma abgetrennt: „${m.anchor},“.`,
            en: `The infinitive clause with “${m.conjunction}” and “${m.verb ?? ''}” is set off by a comma: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0091': {
    kurz: {
      de: 'Nach der vorangestellten Infinitivgruppe steht ein Komma.',
      en: 'A comma follows the fronted infinitive clause.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0091-A',
            de: `Die Infinitivgruppe mit „${m.conjunction}“ steht am Satzanfang und endet mit „${m.anchor}“; danach folgt „${m.verb ?? ''}“. Dazwischen steht ein Komma: „${m.anchor},“.`,
            en: `The infinitive clause with “${m.conjunction}” opens the sentence and ends with “${m.anchor}”; “${m.verb ?? ''}” follows. A comma belongs between them: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0092': {
    kurz: {
      de: 'Komma vor der erweiterten Infinitivgruppe fehlt.',
      en: 'Comma before the extended infinitive group is missing.',
    },
    waehle: (m) =>
      m && m.anchor
        ? m.structure === 'infinitive-closing'
          ? {
              id: 'OG-TPL-KOMMA-0092-B',
              de: `Die Infinitivgruppe zu „${m.noun ?? ''}“ ist eingeschoben und endet mit „${m.anchor}“; danach steht ein Komma: „${m.anchor},“.`,
              en: `The infinitive group depending on “${m.noun ?? ''}” is inserted and ends with “${m.anchor}”; a comma follows: “${m.anchor},”.`,
            }
          : {
              id: 'OG-TPL-KOMMA-0092-A',
              de: `Die erweiterte Infinitivgruppe hängt vom Nomen „${m.noun ?? m.anchor}“ ab und wird durch ein Komma abgetrennt: „${m.anchor},“.`,
              en: `The extended infinitive group depends on the noun “${m.noun ?? m.anchor}” and is set off by a comma: “${m.anchor},”.`,
            }
        : null,
  },
  'OG-DE-KOMMA-0093': {
    kurz: {
      de: 'Komma vor der erweiterten Infinitivgruppe fehlt.',
      en: 'Comma before the extended infinitive group is missing.',
    },
    waehle: (m) =>
      m && m.anchor
        ? {
            id: 'OG-TPL-KOMMA-0093-A',
            de: `Die erweiterte Infinitivgruppe hängt vom Adjektiv „${m.adjective ?? m.anchor}“ ab und wird durch ein Komma abgetrennt: „${m.anchor},“.`,
            en: `The extended infinitive group depends on the adjective “${m.adjective ?? m.anchor}” and is set off by a comma: “${m.anchor},”.`,
          }
        : null,
  },
  'OG-DE-KOMMA-0094': {
    kurz: {
      de: 'Komma vor der erweiterten Infinitivgruppe fehlt.',
      en: 'Comma before the extended infinitive group is missing.',
    },
    waehle: (m) =>
      m && m.anchor && m.conjunction
        ? {
            id: 'OG-TPL-KOMMA-0094-A',
            de: `Hinter „${m.anchor}“ fehlt ein Komma. Die erweiterte Infinitivgruppe mit „${m.conjunction}“ wird durch Komma abgetrennt, z. B. „Sie plante, den Pass bald zu sichern.“`,
            en: `A comma is missing after “${m.anchor}”. The extended infinitive group with “${m.conjunction}” is set off by a comma, for example “She planned, to secure the pass soon.”`,
          }
        : null,
  },
  'OG-DE-KOMMA-0095': {
    kurz: { de: 'Hier steht kein Komma im Prädikat.', en: 'No comma belongs inside the predicate here.' },
    waehle: (m) =>
      m && m.anchor
        ? m.structure === 'gilt-es'
          ? {
              id: 'OG-TPL-KOMMA-0095-B',
              de: `Nach „${m.anchor}“ steht kein Komma: Das vorangestellte Objekt gehört zur Gruppe mit „zu ${m.verb ?? ''}“, und „gilt es zu …“ bildet ein Prädikat.`,
              en: `No comma follows “${m.anchor}”: the fronted object belongs to the group with “zu ${m.verb ?? ''}”, and “gilt es zu …” forms one predicate.`,
            }
          : {
              id: 'OG-TPL-KOMMA-0095-A',
              de: `„${m.anchor}“ bildet mit „zu ${m.verb ?? ''}“ ein mehrteiliges Prädikat; das Komma dazwischen entfällt.`,
              en: `“${m.anchor}” forms one multi-part predicate with “zu ${m.verb ?? ''}”; the comma between them is dropped.`,
            }
        : null,
  },
  // >>> P7KOMMAINF END
});

/** Merkmale als Schluessel-Wert-Zuordnung; nur bekannte Schluessel, Werte ohne Steuerzeichen und gekuerzt. */
// GL-P2 (Präzisionsrunde, G24): Hinweisvorlagen der Familien ZEICHEN und ORTHO. Sie gelten nur, wenn das Merkmal „bedeutung“ den
// Wert „offen“ trägt (Befundart Hinweis oder Option). Die Meldung enthält kein Wahrscheinlichkeitswort; die Bedeutung entscheidet.
const HINWEISE_GL_P2 = Object.freeze({
  'OG-DE-ZEICHEN-0001': (m) => ({
    id: 'OG-TPL-ZEICHEN-0001-H',
    de: `Der Gedankenstrich bei „${m.verb ?? ''}“ und „${m.verb2 ?? ''}“ kann einen Einschub öffnen, dessen zweiter Strich fehlt, oder einen Erwartungswechsel anzeigen. Je nach Bedeutung des Satzes ist der zweite Strich nötig oder nicht.`,
    en: `The dash before “${m.verb2 ?? ''}” can open an aside whose second dash is missing, or mark a change of expectation. Depending on the meaning of the sentence, the second dash is needed or not.`,
    kurz: {
      de: 'Strich: Einschub oder Erwartungswechsel, je nach Bedeutung.',
      en: 'Dash: aside or change of expectation, depending on meaning.',
    },
  }),
  'OG-DE-ZEICHEN-0002': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0002-H',
          de: `„${m.anchor}“ steht in Frageform. Der Satz kann aber auch eine Ausrufe-Redensart sein; je nach Bedeutung endet er mit Fragezeichen oder Ausrufezeichen.`,
          en: `“${m.anchor}” stands in question form. The sentence can also be an exclamation idiom; depending on the meaning it ends with a question mark or an exclamation mark.`,
          kurz: {
            de: 'Fragezeichen oder Ausrufezeichen: je nach Bedeutung.',
            en: 'Question mark or exclamation mark: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0004': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0004-H',
          de: `Der Satz endet mit „${m.anchor}“, und es folgt eine Aufzählung. Je nach Bedeutung kündigt „${m.anchor}“ diese Aufzählung an (Doppelpunkt) oder der Satz ist abgeschlossen (Punkt).`,
          en: `The sentence ends with “${m.anchor}”, and a list follows. Depending on the meaning, “${m.anchor}” announces the list (colon) or the sentence is complete (full stop).`,
          kurz: { de: 'Doppelpunkt oder Punkt: je nach Bedeutung.', en: 'Colon or full stop: depending on meaning.' },
        }
      : null,
  'OG-DE-ZEICHEN-0005': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0005-H',
          de: `Der Absatz endet mit „${m.anchor}“ ohne Schlusszeichen. Ob hier ein vollständiger Satz steht oder eine Zeile wie Vers, Überschrift oder Liste, entscheidet der Aufbau des Textes und die Bedeutung.`,
          en: `The paragraph ends with “${m.anchor}” without a final mark. Whether this is a complete sentence or a line such as a verse, heading or list depends on the structure of the text and its meaning.`,
          kurz: {
            de: 'Schlusszeichen am Absatzende: Satz oder Zeile?',
            en: 'Final mark at paragraph end: sentence or line?',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0006': (m) =>
    m.anchor && m.verb
      ? {
          id: 'OG-TPL-ZEICHEN-0006-H',
          de: `Nach dem Doppelpunkt folgt „${m.anchor} ${m.verb} …“. Ob ein angekündigter Satz beginnt (großer Anfangsbuchstabe) oder eine Wortgruppe folgt (kleiner Anfangsbuchstabe), entscheidet die Bedeutung.`,
          en: `After the colon comes “${m.anchor} ${m.verb} …”. Whether an announced sentence begins (capital letter) or a phrase follows (lowercase letter) depends on the meaning.`,
          kurz: {
            de: 'Doppelpunkt: Satz oder Wortgruppe, je nach Bedeutung.',
            en: 'Colon: sentence or phrase, depending on meaning.',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0007': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0007-H',
          de: `Der Doppelpunkt steht vor „${m.anchor}“, ohne dass ein Nomen die Reihung fortsetzt. Ob der Doppelpunkt entfällt oder eine Erläuterung einleitet, entscheidet die Bedeutung.`,
          en: `The colon stands before “${m.anchor}”, without a noun continuing the series. Whether the colon is dropped or introduces an explanation depends on the meaning.`,
          kurz: { de: 'Doppelpunkt vor „und“: je nach Bedeutung.', en: 'Colon before “and”: depending on meaning.' },
        }
      : null,
  'OG-DE-ZEICHEN-0008': (m) =>
    m.anchor && m.conjunction
      ? {
          id: 'OG-TPL-ZEICHEN-0008-H',
          de: `Nach „${m.conjunction}“ steht „${m.anchor}“ klein. Ist „${m.anchor}“ ein angeschlossener Wortteil, gehört ein Ergänzungsstrich davor; ist es ein eigenes Substantiv, wird es großgeschrieben. Die Bedeutung entscheidet.`,
          en: `After “${m.conjunction}” the word “${m.anchor}” is written in lowercase. If “${m.anchor}” is an attached part of a word, a supplementary dash belongs before it; if it is a separate noun, it is capitalised. The meaning decides.`,
          kurz: {
            de: 'Ergänzungsstrich oder Großschreibung: je nach Bedeutung.',
            en: 'Supplementary dash or capital letter: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0009': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0009-H',
          de: `Nach „${m.anchor}“ steht ein einzelnes „s“. Gemeint ist entweder die Verschmelzung „’s“ für „es“ oder ein Buchstabe, etwa in einer Formel; die Bedeutung entscheidet.`,
          en: `After “${m.anchor}” stands a single “s”. Either the contraction “’s” for “es” is meant, or a letter, for example in a formula; the meaning decides.`,
          kurz: {
            de: 'Einzelnes „s“: Verschmelzung oder Buchstabe, je nach Bedeutung.',
            en: 'Single “s”: contraction or letter, depending on meaning.',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0010': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ZEICHEN-0010-H',
          de: `Nach „${m.anchor}“ folgt ein Doppelpunkt und ein Satz mit großem Anfangsbuchstaben. Ob wörtliche Rede gemeint ist, die in Anführungszeichen steht, oder eine indirekte Wiedergabe oder ein Gedanke, entscheidet die Bedeutung.`,
          en: `After “${m.anchor}” comes a colon and a sentence with a capital letter. Whether direct speech in quotation marks is meant, or an indirect report or a thought, depends on the meaning.`,
          kurz: {
            de: 'Wörtliche Rede oder Wiedergabe: je nach Bedeutung.',
            en: 'Direct speech or report: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ZEICHEN-0011': (m) =>
    m.structure === 'nested-quote'
      ? {
          id: 'OG-TPL-ZEICHEN-0011-O',
          de: `Innerhalb einer Anführung steht eine weitere Anführung in doppelten Anführungszeichen. Die Regel empfiehlt halbe Anführungszeichen; doppelte sind eine zulässige Variante, die in literarischen Texten üblich ist.`,
          en: `Inside a quotation a further quotation stands in double quotation marks. The rule recommends single quotation marks; double ones are an acceptable variant that is common in literary texts.`,
          kurz: {
            de: 'Option: halbe statt doppelter Anführungszeichen.',
            en: 'Option: single instead of double quotation marks.',
          },
        }
      : null,
  'OG-DE-ORTHO-0002': (m) =>
    m.structure === 'nominalverbindung' && m.anchor && m.verb
      ? {
          id: 'OG-TPL-ORTHO-0002-H',
          de: `„${m.anchor} ${m.verb}“ kann hier eine Nominalverbindung sein („${m.expected ?? ''}“) oder ein Verb mit seinem Objekt. Die Bedeutung des Satzes entscheidet.`,
          en: `“${m.anchor} ${m.verb}” can here be a noun compound (“${m.expected ?? ''}”) or a verb with its object. The meaning of the sentence decides.`,
          kurz: {
            de: 'Nominalverbindung oder getrennt: je nach Bedeutung.',
            en: 'Noun compound or separate words: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ORTHO-0004': (m) =>
    m.pronoun
      ? {
          id: 'OG-TPL-ORTHO-0004-H',
          de: `„${m.pronoun}“ kann die Anredeform „${m.expected ?? 'Sie'}“ sein oder die dritte Person. Ob die Person angesprochen wird, entscheidet die Bedeutung des Satzes.`,
          en: `“${m.pronoun}” can be the form of address “${m.expected ?? 'Sie'}” or the third person. Whether the person is addressed depends on the meaning of the sentence.`,
          kurz: {
            de: 'Anrede „Sie“ oder dritte Person: je nach Bedeutung.',
            en: '“Sie” as form of address or third person: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ORTHO-0005': (m) =>
    m.anchor
      ? {
          id: 'OG-TPL-ORTHO-0005-H',
          de: `„${m.anchor}“ kann hier Adverb oder Verbzusatz sein. Ob „${m.expected ?? ''}“ zusammengeschrieben wird, entscheidet die Bedeutung des Satzes.`,
          en: `“${m.anchor}” can here be an adverb or a verb particle. Whether “${m.expected ?? ''}” is written as one word depends on the meaning of the sentence.`,
          kurz: {
            de: '„wieder“: Adverb oder Verbzusatz, je nach Bedeutung.',
            en: '“wieder”: adverb or verb particle, depending on meaning.',
          },
        }
      : null,
  'OG-DE-ORTHO-0006': (m) =>
    m.anchor && m.expected
      ? {
          id: 'OG-TPL-ORTHO-0006-H',
          de: `Nach dem Modalverb „${m.anchor}“ steht ein Infinitiv, der als „${m.expected}“ zusammengeschrieben würde. Ob der Vorsatz ein Verbzusatz oder ein Adverb ist, entscheidet die Bedeutung.`,
          en: `After the modal verb “${m.anchor}” stands an infinitive that would be written as “${m.expected}”. Whether the prefix is a verb particle or an adverb depends on the meaning.`,
          kurz: {
            de: 'Verbzusatz oder Adverb vor dem Infinitiv: je nach Bedeutung.',
            en: 'Verb particle or adverb before the infinitive: depending on meaning.',
          },
        }
      : null,
  'OG-DE-ORTHO-0008': (m) =>
    m.pronoun
      ? {
          id: 'OG-TPL-ORTHO-0008-H',
          de: `„Leid“ folgt auf „${m.pronoun}“ nach „${m.anchor ?? 'tut'}“. Ist „Leid“ das Adjektiv der Wendung „tut mir leid“ oder das Substantiv der Wendung „Leid tun“, entscheidet die Bedeutung des Satzes.`,
          en: `“Leid” follows “${m.pronoun}” after “${m.anchor ?? 'tut'}”. Whether “Leid” is the adjective of the phrase “tut mir leid” or the noun of the phrase “Leid tun” depends on the meaning of the sentence.`,
          kurz: { de: '„Leid“ oder „leid“: je nach Bedeutung.', en: '“Leid” or “leid”: depending on meaning.' },
        }
      : null,
});
// GL-P2 Runde 2 (G27, Fachurteil): Fehlervorlagen der neuen sicheren Teilzweige (Gedankenstrich, Nomen-Verbindung).
const FEHLER_GL_P2 = Object.freeze({
  'OG-DE-ZEICHEN-0001': (m) =>
    // F9-DE: the branch of the supplementary hyphen (a space before the hyphen, a compound after "und", "oder" or a comma);
    // its bracket comes from the rule's structureNormShort (rules-metadata.mjs).
    m.structure === 'ergaenzungsstrich'
      ? {
          id: 'OG-TPL-ZEICHEN-0001-E',
          de: 'Vor dem Ergänzungsstrich steht kein Leerzeichen: Der Strich steht für einen ausgelassenen Wortteil und schließt direkt an das Wort an.',
          en: 'No space belongs before the supplementary hyphen: it stands for an omitted part of the word and is attached directly to the word.',
          kurz: { de: 'Leerzeichen vor dem Ergänzungsstrich.', en: 'Space before the supplementary hyphen.' },
        }
      : m.structure === 'gedankenstrich' && m.anchor
        ? {
            id: 'OG-TPL-ZEICHEN-0001-G',
            de: 'Zwischen zwei Wörtern steht ein Bindestrich mit Leerzeichen davor und danach. Als Gedankenstrich wird der Halbgeviertstrich „–“ gesetzt; der Bindestrich „-“ ist hier falsch.',
            en: 'Between two words stands a hyphen with spaces before and after it. A dash is written as the en dash “–”; the hyphen “-” is wrong here.',
            kurz: { de: 'Bindestrich statt Gedankenstrich.', en: 'Hyphen instead of dash.' },
          }
        : null,
});
for (const [regel, hinweis] of Object.entries(HINWEISE_GL_P2)) {
  const eintrag = VORLAGEN[regel];
  if (!eintrag) continue;
  const bisher = eintrag.waehle;
  const familie = regel.startsWith('OG-DE-ZEICHEN-') ? 'ZEICHEN' : 'ORTHO';
  eintrag.waehle = (m) => {
    if (m.bedeutung !== 'offen') return FEHLER_GL_P2[regel]?.(m) ?? bisher(m);
    return (
      hinweis(m) ?? {
        id: `OG-TPL-${familie}-${regel.slice(-4)}-N`,
        de: 'Die Bedeutung des Satzes entscheidet, ob hier ein Fehler vorliegt; die Stelle wird nur als Hinweis gemeldet.',
        en: 'The meaning of the sentence decides whether an error is present; this place is reported only as a note.',
        kurz: { de: 'Hinweis: die Bedeutung entscheidet.', en: 'Note: the meaning decides.' },
      }
    );
  };
}

function merkmale(evidence) {
  const roh = Array.isArray(evidence) ? evidence : Object.entries(evidence ?? {});
  const m = {};
  for (const eintrag of roh) {
    if (!Array.isArray(eintrag) || eintrag.length !== 2) continue;
    const [k, v] = eintrag;
    if (!MERKMALE.includes(k) || typeof v !== 'string') continue;
    m[k] = v
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .slice(0, EXPLAIN_LIMITS.slot);
  }
  return m;
}

/** A text cut to `limit` UTF-16 units with „…“ at the end; the cut never splits a surrogate pair. */
function capped(text, limit) {
  if (text.length <= limit) return text;
  let end = limit - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

/**
 * The text of a template with its bracket, under the cap of a message (German and English alike): the bracket stays whole. Without a
 * bracket the text is cut as any message; with one, a text too long for both is shortened before the bracket (" (bracket).").
 * Exported for the boundary tests of every bracket form; explain() is its only product caller.
 */
export function withBracket(text, reference, limit) {
  if (!reference) return capped(text, limit);
  const bracket = ` (${reference}).`;
  const body = text.replace(/\.$/u, '');
  return body.length + bracket.length <= limit
    ? `${body}${bracket}`
    : `${capped(body, limit - bracket.length)}${bracket}`;
}

/**
 * Bracket of each rule, validated once at module load by norm-display.mjs (the one place that decides what a message
 * may cite): {de, en} or null (no bracket). No fallback to `normRef`.
 */
const NORM_DISPLAY = new Map(getAllRuleMetadata().map((meta) => [meta.id, displayNormReference(meta.normShort)]));

/**
 * Bracket of a branch (rules-metadata.mjs, structureNormShort): rule id → (value of the evidence key `structure` → {de, en} or null),
 * validated once at module load like NORM_DISPLAY. A refused entry is null: that branch shows no bracket.
 */
const BRANCH_NORM_DISPLAY = new Map(
  getAllRuleMetadata()
    .filter((meta) => meta.structureNormShort)
    .map((meta) => [
      meta.id,
      new Map(
        Object.entries(meta.structureNormShort).map(([structure, short]) => [structure, displayNormReference(short)])
      ),
    ])
);

/** The bracket of a finding: the entry of its branch if the rule's table has one, else the rule's. The structure value is only a key. */
function bracketOf(id, structure) {
  const branches = BRANCH_NORM_DISPLAY.get(id);
  if (branches && typeof structure === 'string' && branches.has(structure)) return branches.get(structure);
  return NORM_DISPLAY.get(id) ?? null;
}

/**
 * Erklaerung eines Rohbefunds. Wirft TypeError bei unbekannter Regel (Programmierfehler, kein Benutzerfehler).
 * @returns {{templateId: string, de: string, en: string, message: string, shortMessage: string}}
 */
export function explain(finding, { uiLanguage = 'de' } = {}) {
  if (!finding || typeof finding !== 'object') throw new TypeError('finding required');
  const id = finding.ruleId ?? finding.ruleKey;
  const meta = getRuleMetadata(id);
  const vorlage = VORLAGEN[id];
  if (!meta || !vorlage) throw new TypeError(`unbekannte Regel: ${id}`);
  const m = merkmale(finding.evidence);
  const gewaehlt = vorlage.waehle(m, finding.findingKind);
  // Normbezug steht im Text (Vorlage ohne Schlusspunkt, danach öffentlicher Verweis in Klammern); ohne Verweis entfällt die Klammer.
  const norm = bracketOf(id, m.structure);
  const limit = EXPLAIN_LIMITS.message;
  const t = gewaehlt
    ? { id: gewaehlt.id, de: withBracket(gewaehlt.de, norm?.de, limit), en: withBracket(gewaehlt.en, norm?.en, limit) }
    : {
        id: `OG-TPL-${meta.family}-${id}-F`,
        de: capped(
          norm ? `Die Regel ${norm.de} ist an dieser Stelle verletzt.` : 'Die Regel ist an dieser Stelle verletzt.',
          limit
        ),
        en: capped(
          norm ? `The rule ${norm.en} is violated at this place.` : 'The rule is violated at this place.',
          limit
        ),
      };
  const { de, en } = t;
  const message = uiLanguage === 'en' ? en : de;
  // GL-P3: Eine gewählte Vorlage darf eine eigene Kurzbeschreibung tragen (Hinweise sind keine Fehler); sonst gilt die Regel.
  const kurzVorlage = gewaehlt?.kurz ?? vorlage.kurz;
  const kurz = uiLanguage === 'en' ? kurzVorlage.en : kurzVorlage.de;
  return Object.freeze({
    templateId: t.id,
    de,
    en,
    message,
    shortMessage: capped(kurz, EXPLAIN_LIMITS.shortMessage),
  });
}
