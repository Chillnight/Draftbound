// W7-GrammatikEngine: Familie KOMMA, direkte Rede OG-DE-KOMMA-0006 (Komma nach dem schließenden Anführungszeichen vor dem
// Trägersatz bzw. zwischen eingeschobenem Trägersatz und folgender Rede fehlt), vorbehaltlich C0. Teilaufgabe M3-D7.
// Grundlage: Q-N01 RW2024 § 79 E1 (1)–(3) (Z. 15870–15940): Folgt der Trägersatz oder ein Teil davon nach der angeführten
// Einheit, steht nach dem schließenden Anführungszeichen ein Komma („Komm bald wieder!“, rief sie); ist der Trägersatz
// eingeschoben, steht links und rechts ein Komma („Ich werde“, versicherte sie, „bald wiederkommen.“). Satzzeichen zur
// angeführten Einheit stehen vor dem schließenden Anführungszeichen, Satzzeichen zum Trägersatz danach.
// Muster A: Anführungsende (Wort oder „!“/„?“ davor), danach ein finites Verb des Sagens (Liste liste_m3::sprechverb).
// Muster B: zwischen zwei Redeteilen steht ein kurzer Trägersatz (1 bis 4 Wörter, ohne Satzzeichen außer einem Komma direkt
// nach dem ersten Redeende); nach seinem letzten Wort fehlt das Komma. Nur Satzzeichenstellung: Wörter in der Rede werden
// nicht bewertet, Mundart ist kein Auslöser. Muster A verlangt, dass die Anführung am Satzanfang steht (nach Satzende,
// Doppelpunkt, Gedankenstrich oder Zeilenende); Erwähnungen im Satz (Anführung nach Wort, Komma oder Klammer) bleiben
// ohne Befund. Dialogsegmente aus seg.dialogues; je Anführungszeichen höchstens ein Befund. O(n) je Satz.
// F13 (version 4): Muster A trägt auch ein Vollverb außerhalb der Liste (carrier.rs, e/l) und liest eine Auslassung oder einen Gedankenstrich
// vor dem schließenden Zeichen wie „!“/„?“. Muster C (OG-DE-HINWEIS-0011 version 2): ohne Schlusszeichen der Rede ein eigener Satz dahinter.
// F14-K (version 5): the seven verbs of the voice (liste_m3::voice_verb) keep every condition of a full verb and report at the level of
// the list verbs where they carry.
use super::super::noun_group::nominative_group;
use super::super::p18a::lz_word;
use super::carrier::{self, Quotation, Subject};
use super::liste_m3 as m3;
use super::{finding_word_token, finding_word_token_kind};
use crate::contract::{Kind, Segmentation, Sentence, Token, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::tags;
use crate::rules::words::{analyze, fin_list, number_is, person_is, Wd};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0006: &str = "OG-DE-KOMMA-0006";
/// F13: the hint of pattern C (a sentence of its own behind a quotation without an end mark); the rule's comma branch lives in
/// zeichen/e_regeln.rs (precedent of a rule reported by another family: komma/p18b.rs reports OG-DE-ZEICHEN-0039).
const ID_HINWEIS_0011: &str = "OG-DE-HINWEIS-0011";
/// F13: confidence of the hint of pattern C, as the comma branch of the same rule (hint, never shown as an error).
const KONF_HINWEIS: u16 = 850;
/// F13: a full verb outside the list carries the quotation as a likely error in every branch (release decision 3): the quotation can still be
/// the object or the subject of the verb.
const KONF_FULL_VERB: u16 = 850;
/// Konfidenzen (Tausendstel). GLP1-018 (Wort vor dem Anführungsende) und GLP1-020 (Muster B): 900 (§ 79 E1 (2) und (3)).
/// GLP1-019 (Redeende mit „!“ oder „?“, § 79 E1 (2) und (4)): 900 bei kleingeschriebenem Trägersatz (Satzgrenze sicher), sonst 820
/// (Kennung, Großschreibung des Trägersatzes = mögliche Satzgrenze). Nur moderne Schreibung (epoche_modern).
const KONF_AUSRUF: u16 = 820;
const KONF_AUSRUF_SICHER: u16 = 900;
const KONF_WORT: u16 = 900;
const KONF_EINGESCHOBEN: u16 = 900;
/// F5c: hint for the generic „man“ (G41: only meaning separates a speech event from a mentioned expression).
const KONF_GENERISCH: u16 = 850;
/// Höchstens so viele Wörter bildet ein eingeschobener Trägersatz zwischen zwei Redeteilen (Vorsicht vor Fehlalarmen).
const MAX_TRAEGER_WOERTER: usize = 4;

/// Prüft die Anführungszeichen eines Satzes (Muster A am schließenden, Muster B am öffnenden Zeichen). O(n) je Satz.
pub fn check(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let tokens = &seg.tokens;
    let lo = satz.tok_start as usize;
    let hi = (satz.tok_end as usize).min(tokens.len());
    for k in lo..hi {
        let Some(t) = tokens.get(k).copied() else {
            continue;
        };
        if t.kind != TokenKind::Punct {
            continue;
        }
        if let Ok(j) = seg.dialogues.binary_search_by_key(&t.end, |d| d.quote_end) {
            pattern_a(ctx, seg, k, j);
            pattern_c(ctx, seg, k, j);
        }
        if let Ok(j) = seg
            .dialogues
            .binary_search_by_key(&t.start, |d| d.quote_start)
        {
            if j >= 1 {
                pattern_b(ctx, seg, j);
            }
        }
    }
}

/// F13: what stands directly before the closing mark of pattern A.
#[derive(Clone, Copy, PartialEq, Eq)]
enum QuoteEnd {
    /// A word or a number.
    Word,
    /// „!“ or „?“.
    Mark,
    /// An ellipsis, three dots or a dash: the speech breaks off (breaks_off).
    BreaksOff,
}

/// Muster A: das schließende Anführungszeichen tokens[k] gehört zum Dialogsegment j; es folgt direkt ein Verb des Sagens
/// (F13: oder ein Vollverb außerhalb der Liste, full_verb_carries).
fn pattern_a(ctx: &mut Ctx, seg: &Segmentation, k: usize, j: usize) {
    let tokens = &seg.tokens;
    let Some(d) = seg.dialogues.get(j).copied() else {
        return;
    };
    // Das öffnende Zeichen steht am Satzanfang (opens_sentence).
    let Some(oi) = find_start(tokens, d.quote_start) else {
        return;
    };
    if !opens_sentence(ctx, tokens, oi) {
        return;
    }
    // Redeende: Wort, „!“ oder „?“ (kein Komma, Semikolon, Doppelpunkt oder Punkt davor); F13 (version 4): auch eine Auslassung oder ein
    // Gedankenstrich (breaks_off; RW 2024 § 78 E2, § 79 E1 (4)).
    let Some(p) = prev_ns(tokens, k) else { return };
    let tp = tokens[p];
    let end = match tp.kind {
        TokenKind::Word | TokenKind::Number => QuoteEnd::Word,
        TokenKind::Punct if matches!(txt(ctx.text, &tp), "!" | "?") => QuoteEnd::Mark,
        TokenKind::Punct if breaks_off(ctx.text, tokens, p) => QuoteEnd::BreaksOff,
        _ => return,
    };
    // F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
    // Der Zweig „!“/„?“ (F13: und die Auslassung) schweigt außerhalb der modernen Schreibung (epoche_modern); Wortzweig und Muster B bleiben
    // unberührt.
    let konf = match end {
        QuoteEnd::Word => KONF_WORT,
        QuoteEnd::Mark | QuoteEnd::BreaksOff if epoche_modern(ctx) => KONF_AUSRUF,
        _ => return,
    };
    // Trägersatz: das nächste Wort ist ein finites Verb des Sagens (F13: oder ein Vollverb, siehe unten).
    let Some(q) = next_ns(tokens, k) else { return };
    // GLP1-019: Trägersatz kleingeschrieben = eindeutige Fortsetzung des Satzes. F13: behind an ellipsis or a dash only a lower-case
    // carrier continues the sentence; a capital opens a new one („„Ich weiß …“ Er schwieg.“).
    let lower_carrier = txt(ctx.text, &tokens[q])
        .chars()
        .next()
        .is_some_and(|c| c.is_lowercase());
    if end == QuoteEnd::BreaksOff && !lower_carrier {
        return;
    }
    let list_verb = is_sprechverb(ctx, tokens[q]);
    // F14-K (version 5): a verb of the voice (liste_m3::voice_verb) is a full verb for every condition below and reports at the level of
    // the list verbs where it carries.
    let voice_verb = !list_verb && is_voice_verb(ctx, tokens[q]);
    if !list_verb && !is_full_verb(ctx, tokens[q]) {
        return;
    }
    // F5b (rule version 2): without a subject behind the verb the quotation is a constituent of the sentence, not speech.
    // F5c (rule version 3): also where the saying is negated; the generic „man“ in the present tense is a hint.
    let words = clause_words(ctx, tokens, q);
    let (attribution, subject) = attribution_of(&words);
    if attribution == Attribution::Constituent {
        return;
    }
    if !list_verb && !full_verb_carries(ctx, tokens, (oi, k), end, &words, (attribution, subject)) {
        return;
    }
    let Some(zeichen) = tokens.get(k).copied() else {
        return;
    };
    let evidence = vec![
        ev("anchor", txt(ctx.text, &zeichen)),
        ev("verb", txt(ctx.text, &tokens[q])),
        ev("expected", "comma"),
        ev("structure", "carrier-after-quote"),
    ];
    if !list_verb && !voice_verb {
        finding_word_token(ctx, ID_0006, &zeichen, KONF_FULL_VERB, evidence);
        return;
    }
    let sicher = konf == KONF_AUSRUF && lower_carrier;
    if attribution == Attribution::Generic {
        finding_word_token_kind(ctx, ID_0006, &zeichen, KONF_GENERISCH, evidence, Kind::Hint);
        return;
    }
    finding_word_token(
        ctx,
        ID_0006,
        &zeichen,
        if sicher { KONF_AUSRUF_SICHER } else { konf },
        evidence,
    );
}

/// F13: the speech breaks off before its closing mark at tokens[p]: an ellipsis „…“, the last of three dots written together, or a dash („–“,
/// „—“, or the hyphen that stands for one).
fn breaks_off(text: &str, tokens: &[Token], p: usize) -> bool {
    match txt(text, &tokens[p]) {
        "…" | "–" | "—" | "-" => true,
        "." => {
            p >= 2
                && (1..=2).all(|back| {
                    let (dot, next) = (tokens[p - back], tokens[p - back + 1]);
                    txt(text, &dot) == "." && dot.end == next.start
                })
        }
        _ => false,
    }
}

/// F13: the word is a full verb outside the list that can carry the quotation: read in full, lower case, a finite reading and no reading as
/// an auxiliary or a modal verb („war“, „hatte“, „wurde“, „konnte“ never carry).
fn is_full_verb(ctx: &Ctx, t: Token) -> bool {
    if t.kind != TokenKind::Word {
        return false;
    }
    let Some(w) = analyze(ctx.text, &t, false, ctx.lex, ctx.region) else {
        return false;
    };
    !w.truncated
        && !w.declared
        && !w.first_upper()
        && w.an.iter().any(|a| tags::finite(&a.tag).is_some())
        && !w
            .an
            .iter()
            .any(|a| a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD"))
}

/// F13 (OG-DE-KOMMA-0006 version 4, release decision 2): a full verb outside the list carries the quotation only where the clause behind it
/// reports a speech event (F5b, F5c) whose subject stands directly behind the verb and is: (base) a personal pronoun in the nominative other
/// than „es“, a name, or a noun with a name behind it, with a clause of its own in the quotation; (W1) behind „!“, „?“, an ellipsis or a
/// dash the same subjects with a phrase or a single word as the quotation; (W2) behind the same marks a determiner group in the nominative.
/// Never „es“, „man“, a bare noun, a word without a nominative reading, a subject further back. No list of verbs or of their frames: the
/// quotation as the subject or the object of such a verb is the named price (error/likely).
fn full_verb_carries(
    ctx: &Ctx,
    tokens: &[Token],
    (oi, k): (usize, usize),
    end: QuoteEnd,
    words: &[Wd],
    (attribution, subject): (Attribution, Option<usize>),
) -> bool {
    if attribution != Attribution::Speech || subject != Some(1) {
        return false;
    }
    let marked = end != QuoteEnd::Word;
    match carrier::subject_class(words) {
        Subject::Pronoun | Subject::Name | Subject::TitleAndName => {
            marked
                || carrier::quotation_class(&quotation_words(ctx, tokens, oi, k))
                    == Quotation::Clause
        }
        Subject::DeterminerInNominative => marked,
        Subject::Other => false,
    }
}

/// F13: the words of the quotation between the opening mark tokens[oi] and the closing mark tokens[k], the first read as the start of a
/// sentence.
fn quotation_words<'t>(ctx: &Ctx<'t, '_>, tokens: &[Token], oi: usize, k: usize) -> Vec<Wd<'t>> {
    tokens
        .get(oi + 1..k)
        .unwrap_or(&[])
        .iter()
        .filter(|t| matches!(t.kind, TokenKind::Word | TokenKind::Number))
        .enumerate()
        .filter_map(|(i, t)| analyze(ctx.text, t, i == 0, ctx.lex, ctx.region))
        .collect()
}

/// The opening mark tokens[oi] stands at the start of a sentence: nothing before it, a break, an end mark, a colon or a dash. Behind a
/// word, a comma or a bracket the quotation is mentioned inside the sentence („wenn „allerdings“ sagte, …“), no speech. Shared by patterns A
/// and C (F13).
fn opens_sentence(ctx: &Ctx, tokens: &[Token], oi: usize) -> bool {
    match prev_ns(tokens, oi) {
        None => true,
        Some(p) => match tokens[p].kind {
            TokenKind::Punct => matches!(
                txt(ctx.text, &tokens[p]),
                "." | "!" | "?" | "…" | ":" | "–" | "—" | "-" | "\u{2011}" | "\u{2010}"
            ),
            TokenKind::BlockBreak | TokenKind::SoftBreak => true,
            _ => false,
        },
    }
}

/// Pattern C (F13, OG-DE-HINWEIS-0011 version 2): the closing mark tokens[k] of dialogue j stands directly behind a word, and behind it, after
/// a space, a capitalised word opens a sentence of its own (carrier::opens_own_sentence); the quotation opens the sentence. The end mark of
/// the speech is missing (RW 2024 § 67, § 79 E1): a period, „!“ or „?“ inside the quotation, or a comma and a lower-case carrier. Only the
/// meaning decides, so the finding is a hint on the capitalised word without a value. Modern spelling only, as the comma branch of the hint.
fn pattern_c(ctx: &mut Ctx, seg: &Segmentation, k: usize, j: usize) {
    if !epoche_modern(ctx) {
        return;
    }
    let tokens = &seg.tokens;
    let Some(d) = seg.dialogues.get(j).copied() else {
        return;
    };
    let Some(oi) = find_start(tokens, d.quote_start) else {
        return;
    };
    if !opens_sentence(ctx, tokens, oi) {
        return;
    }
    let Some(p) = prev_ns(tokens, k) else { return };
    if !matches!(tokens[p].kind, TokenKind::Word | TokenKind::Number) {
        return;
    }
    if tokens.get(k + 1).is_none_or(|t| t.kind != TokenKind::Space) {
        return;
    }
    let words = sentence_words(ctx, tokens, k + 2);
    let Some(first) = words.first() else { return };
    if !first.first_upper() || !carrier::opens_own_sentence(&words) {
        return;
    }
    let Some(rule) = rule_index(ID_HINWEIS_0011) else {
        return;
    };
    let finding = Finding {
        rule,
        start: first.start,
        end: first.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: KONF_HINWEIS,
        evidence: vec![
            ev("anchor", first.text),
            ev("structure", "no-mark-before-sentence"),
        ],
    };
    ctx.push_with_kind(finding, Kind::Hint);
}

/// F13: the words from tokens[at] up to the next mark or break, at most three, the first read as the start of a sentence (pattern C).
fn sentence_words<'t>(ctx: &Ctx<'t, '_>, tokens: &[Token], at: usize) -> Vec<Wd<'t>> {
    let mut words: Vec<Wd> = Vec::new();
    for token in tokens.get(at..).unwrap_or(&[]) {
        match token.kind {
            TokenKind::Space => {}
            TokenKind::Word if words.len() < 3 => {
                match analyze(ctx.text, token, words.is_empty(), ctx.lex, ctx.region) {
                    Some(word) => words.push(word),
                    None => break,
                }
            }
            _ => break,
        }
    }
    words
}

/// Muster B: zwischen dem schließenden Zeichen des Dialogsegments j-1 und dem öffnenden Zeichen des Segments j steht
/// ein kurzer Trägersatz ohne Satzzeichen; er beginnt mit einem Verb des Sagens; das Komma nach seinem letzten Wort fehlt.
fn pattern_b(ctx: &mut Ctx, seg: &Segmentation, j: usize) {
    let tokens = &seg.tokens;
    let (Some(d1), Some(d2)) = (
        seg.dialogues.get(j - 1).copied(),
        seg.dialogues.get(j).copied(),
    ) else {
        return;
    };
    let (Some(o2), Some(c1)) = (
        find_start(tokens, d2.quote_start),
        find_end(tokens, d1.quote_end),
    ) else {
        return;
    };
    if c1 >= o2 {
        return;
    }
    let Some(mut m) = next_ns(tokens, c1) else {
        return;
    };
    // Ein Komma direkt nach dem ersten Redeende gehört zur Einschubstelle (rechts davon) und blockiert nicht.
    if m < o2 && tokens[m].kind == TokenKind::Punct && txt(ctx.text, &tokens[m]) == "," {
        let Some(n) = next_ns(tokens, m) else { return };
        m = n;
    }
    if m >= o2 {
        return;
    }
    let mut woerter = 0usize;
    for x in &tokens[m..o2] {
        match x.kind {
            TokenKind::Word | TokenKind::Number => woerter += 1,
            TokenKind::Space => {}
            _ => return,
        }
    }
    if woerter == 0 || woerter > MAX_TRAEGER_WOERTER {
        return;
    }
    let Some(last) = prev_ns(tokens, o2) else {
        return;
    };
    if last < m || tokens[last].kind != TokenKind::Word || tokens[m].kind != TokenKind::Word {
        return;
    }
    if !is_sprechverb(ctx, tokens[m]) {
        return;
    }
    let Some(anker) = tokens.get(last).copied() else {
        return;
    };
    let evidence = vec![
        ev("anchor", txt(ctx.text, &anker)),
        ev("verb", txt(ctx.text, &tokens[m])),
        ev("expected", "comma"),
        ev("structure", "carrier-inserted"),
    ];
    // F5c (rule version 3): with the generic „man“ in the present tense the carrier may mention the quotation: a hint.
    if speech_attribution(ctx, tokens, m) == Attribution::Generic {
        finding_word_token_kind(ctx, ID_0006, &anker, KONF_GENERISCH, evidence, Kind::Hint);
        return;
    }
    finding_word_token(ctx, ID_0006, &anker, KONF_EINGESCHOBEN, evidence);
}

/// Das Wort ist ein finites Verb des Sagens (Lemma aus liste_m3::sprechverb). Gekürzte oder unbekannte Analysen: nein.
fn is_sprechverb(ctx: &Ctx, t: Token) -> bool {
    if t.kind != TokenKind::Word {
        return false;
    }
    let Some(w) = analyze(ctx.text, &t, false, ctx.lex, ctx.region) else {
        return false;
    };
    if w.truncated || w.declared {
        return false;
    }
    w.an.iter()
        .any(|a| m3::sprechverb(&a.lemma) && tags::finite(&a.tag).is_some())
}

/// F14-K: the word is a finite verb of the voice (lemma of liste_m3::voice_verb), read as is_sprechverb reads the list verbs.
fn is_voice_verb(ctx: &Ctx, t: Token) -> bool {
    if t.kind != TokenKind::Word {
        return false;
    }
    let Some(w) = analyze(ctx.text, &t, false, ctx.lex, ctx.region) else {
        return false;
    };
    if w.truncated || w.declared {
        return false;
    }
    w.an.iter()
        .any(|a| m3::voice_verb(&a.lemma) && tags::finite(&a.tag).is_some())
}

/// Indefinite pronouns for a thing: behind a speech verb they are its object, not the speaker („„Nein“ sagte ihm nichts.“).
/// The dictionary gives the three words no common feature (PRO:IND without gender, PRO:DEM), so the class is named here.
const NEUTER_INDEFINITE_PRONOUNS: [&str; 3] = ["nichts", "etwas", "alles"];

/// Word classes of a pronoun that can be the subject on its own („sie“, „man“, „niemand“, „einer“, „alle“).
const PRONOUN_CLASSES: [&str; 3] = ["PRO:PER", "PRO:DEM", "PRO:IND"];

/// Word classes of a determiner that opens the subject group („der Mann“, „die anderen“, „ihr Bruder“).
const DETERMINER_CLASSES: [&str; 2] = ["ART:", "PRO:POS"];

/// The numbers a verb form can have (singular, plural): for the third person and for any person.
struct VerbNumbers {
    third: (bool, bool),
    any: (bool, bool),
}

impl VerbNumbers {
    fn of(verb: &Wd) -> Self {
        let fin = fin_list(verb);
        let has = |third_only: bool, number: &str| {
            fin.iter()
                .any(|a| number_is(a, number) && (!third_only || person_is(a, b'3')))
        };
        VerbNumbers {
            third: (has(true, "SIN"), has(true, "PLU")),
            any: (has(false, "SIN"), has(false, "PLU")),
        }
    }
}

/// One of the nominative readings of the word in the given classes has a number of the verb.
fn nominative_in_number(word: &Wd, classes: &[&str], (singular, plural): (bool, bool)) -> bool {
    lz_word(word, classes)
        .iter()
        .any(|reading| reading.kas == 0 && ((reading.plu && plural) || (!reading.plu && singular)))
}

/// The word at `at` is the subject of the verb or opens its subject group: a pronoun in the nominative that agrees with the
/// verb in number („sagte sie“, „rief einer“, „bat eine der Nonnen“; the polite „Sie“ takes the plural verb), or a
/// determiner in the nominative with an adjective or a noun behind it („rief der Mann“, „sagten die anderen“, „rief ein
/// kleines, dürres Männchen“). An indefinite pronoun for a thing is the object of the verb, not the speaker.
fn opens_subject(words: &[Wd], at: usize, numbers: &VerbNumbers) -> bool {
    let word = &words[at];
    if NEUTER_INDEFINITE_PRONOUNS.contains(&word.lower().as_ref()) {
        return false;
    }
    if word.text == "Sie" || nominative_in_number(word, &PRONOUN_CLASSES, numbers.any) {
        return true;
    }
    nominative_in_number(word, &DETERMINER_CLASSES, numbers.third)
        && words.get(at + 1).is_some_and(|next| {
            next.first_upper() || next.an.iter().any(|a| a.tag.starts_with("ADJ:"))
        })
}

/// The word at `at` is a cardinal number that stands for the speakers on its own: no noun follows directly (with one the
/// noun group decides: „zwei Männer“, „drei Mal“), and the verb has the number of the cardinal („riefen drei“, „sagten zwei
/// der Männer“, „riefen vier oder fünf“; „eins“ is the one singular cardinal).
fn cardinal_subject(words: &[Wd], at: usize, (singular, plural): (bool, bool)) -> bool {
    let word = &words[at];
    if !word.an.iter().any(|a| a.tag.starts_with("ZAL")) {
        return false;
    }
    let noun_follows = words.get(at + 1).is_some_and(|next| {
        next.first_upper() && next.an.iter().any(|a| a.tag.starts_with("SUB:"))
    });
    if noun_follows {
        return false;
    }
    if word.lower() == "eins" {
        singular
    } else {
        plural
    }
}

/// The word is a name: declared in the project, a proper name of the dictionary or a capitalised word without a reading.
pub(super) fn is_name(word: &Wd) -> bool {
    word.declared
        || word.an.iter().any(|a| a.tag.starts_with("EIG:"))
        || (word.first_upper() && word.an.is_empty())
}

/// F5c: what the clause behind the speech verb says about the quotation (OG-DE-KOMMA-0006 version 3).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Attribution {
    /// No subject behind the verb, or the saying is negated: the quotation is a constituent of the sentence (a mentioned
    /// expression), no comma stands.
    Constituent,
    /// The subject is the generic „man“ in the present tense and nothing negates: speech event or mentioned expression, only
    /// meaning separates them (grammis /systematische-grammatik/400; G41): a hint.
    Generic,
    /// A speech event is reported: the comma behind the quotation is missing.
    Speech,
}

/// F5c: the words that negate the saying in the clause behind the speech verb, a named closed class (grammis
/// „Negationspartikel“, /systematische-grammatik/563: the scope of „nicht“ is the whole sentence; „Quantifikativ-Pronomen“,
/// /systematische-grammatik/407: „niemand“, „kein-“). The adverbs „nie“ and „niemals“ anywhere in the clause before a
/// comparison; „nicht“ only as its last word or in „nicht mehr“ at its end („nicht ohne Stolz“ negates the word behind it).
/// „nirgends“ and „weder“ of the tag class `negation` are not in it: they negate a place or a member, not the saying.
const NEGATING_ADVERBS: [&str; 2] = ["nie", "niemals"];

/// F5c: the lemmas of a negating subject (with a nominative reading): „niemand“, „keiner“, „kein Mensch“.
const NEGATING_SUBJECT_LEMMAS: [&str; 2] = ["niemand", "kein"];

/// The comparison particle of the unequal comparison: behind a negating subject it names the one who speaks („kein
/// Geringerer als der König“, release C3).
const PARTICLE_OF_INEQUALITY: &str = "als";

/// The comparison particle of the equal comparison and the degree word that announces it („so laut wie er“).
const PARTICLE_OF_EQUALITY: &str = "wie";
const DEGREE_OF_EQUALITY: &str = "so";

/// A coordinator ends the clause behind the speech verb („„Nein“ sagte sie und kam nie wieder.“); a comparison particle
/// („als“, „wie“, also tagged as a coordinator) does not, nor does a word that is also an adverb (the particles „nur“,
/// „doch“, „aber“: „„Nein“ sagte er nicht nur einmal.“).
fn ends_the_clause(word: &Wd) -> bool {
    word.an.iter().any(|a| a.tag.starts_with("KON:NEB"))
        && !word
            .an
            .iter()
            .any(|a| a.tag.starts_with("KON:VGL") || a.tag.starts_with("ADV"))
}

/// Behind the negating subject at `subject` a comparison names the one who speaks: „als“ („kein Geringerer als der König“),
/// or „wie“ behind „so“ („keiner so laut wie er“). The speech event is then reported, not negated.
fn compared_with_the_speaker(lower: &[std::borrow::Cow<'_, str>], subject: usize) -> bool {
    let behind = &lower[subject + 1..];
    behind.iter().any(|word| word == PARTICLE_OF_INEQUALITY)
        || behind
            .iter()
            .position(|word| word == PARTICLE_OF_EQUALITY)
            .is_some_and(|particle| {
                behind[..particle]
                    .iter()
                    .any(|word| word == DEGREE_OF_EQUALITY)
            })
}

/// The saying is negated in the clause behind the verb (`words[0]`), up to the first coordinator: a negating subject that is
/// not compared with the one who speaks, „nie“ or „niemals“, or „nicht“ (also „nicht mehr“) at its end. A negating word
/// behind a comparison particle belongs to the standard of the comparison („so laut wie nie zuvor“, „wie kein anderer“, „wie
/// lange nicht mehr“): the clause then reports a speech event, so only the words before the comparison are read.
fn negates_the_saying(words: &[Wd]) -> bool {
    let end = words
        .iter()
        .skip(1)
        .position(ends_the_clause)
        .map_or(words.len(), |at| at + 1);
    let clause = &words[..end];
    let lower: Vec<std::borrow::Cow<'_, str>> = clause.iter().map(|word| word.lower()).collect();
    let comparison = lower
        .iter()
        .skip(1)
        .position(|word| tags::comparison_particle(word))
        .map(|at| at + 1);
    let before_comparison = comparison.unwrap_or(clause.len());
    // A subject never stands directly behind a preposition („mit keiner Silbe“).
    let negating_subject = (1..before_comparison).any(|at| {
        clause[at]
            .an
            .iter()
            .any(|a| NEGATING_SUBJECT_LEMMAS.contains(&&*a.lemma) && a.tag.contains(":NOM:"))
            && !clause[at - 1].an.iter().any(|a| a.tag.starts_with("PRP"))
            && !compared_with_the_speaker(&lower, at)
    });
    let adverb = lower[..before_comparison]
        .iter()
        .skip(1)
        .any(|word| NEGATING_ADVERBS.contains(&word.as_ref()));
    let last = lower.len().checked_sub(1).map(|at| lower[at].as_ref());
    let before_last = lower.len().checked_sub(2).map(|at| lower[at].as_ref());
    let negation_at_the_end = comparison.is_none()
        && clause.len() >= 2
        && (last == Some("nicht")
            || (last == Some("mehr") && before_last == Some("nicht") && clause.len() >= 3));
    negating_subject || adverb || negation_at_the_end
}

/// F5c: the reading of the clause behind the speech verb `tokens[verb_at]` (pattern B between two parts of speech; F13: pattern A
/// behind the quotation reads `attribution_of` with the subject): a negated saying is a constituent; the generic „man“ in the present
/// tense is a hint; else the answer of `subject_behind_verb` (F5b).
fn speech_attribution(ctx: &Ctx, tokens: &[Token], verb_at: usize) -> Attribution {
    attribution_of(&clause_words(ctx, tokens, verb_at)).0
}

/// The reading of the clause `words` behind the speech verb (`words[0]`), with the index of its subject (F13: pattern A needs both).
fn attribution_of(words: &[Wd]) -> (Attribution, Option<usize>) {
    if words.is_empty() || negates_the_saying(words) {
        return (Attribution::Constituent, None);
    }
    match subject_behind_verb(words) {
        None => (Attribution::Constituent, None),
        Some(at) if words[at].lower() == "man" && present_tense(&words[0]) => {
            (Attribution::Generic, Some(at))
        }
        Some(at) => (Attribution::Speech, Some(at)),
    }
}

/// The verb has a finite reading in the present tense in the third person singular („sagt“, „ruft“), not only a preterite one.
fn present_tense(verb: &Wd) -> bool {
    fin_list(verb)
        .iter()
        .any(|a| person_is(a, b'3') && number_is(a, "SIN") && a.tag.contains(":PRÄ"))
}

/// The words from the speech verb to the next punctuation mark.
fn clause_words<'t>(ctx: &Ctx<'t, '_>, tokens: &[Token], verb_at: usize) -> Vec<Wd<'t>> {
    let mut words: Vec<Wd> = Vec::new();
    for token in tokens.get(verb_at..).unwrap_or(&[]) {
        match token.kind {
            TokenKind::Space => {}
            TokenKind::Word => match analyze(ctx.text, token, false, ctx.lex, ctx.region) {
                Some(word) => words.push(word),
                None => break,
            },
            _ => break,
        }
    }
    words
}

/// F5b: the speech verb `words[0]` behind a quotation opens a carrier clause only if it has its own subject behind it
/// (inversion: „sagte sie“, „rief der Mann“, „sagte zu ihr der Mann“). Without one the quotation is a constituent of the
/// sentence („„Ja“ sagt sich leicht.“) and no comma stands (RW 2024 § 79 (2), mentioned expressions; § 79 E1 (2)).
/// A subject is a pronoun or a determiner in the nominative (opens_subject), a name, a cardinal number without a noun
/// (cardinal_subject), or a noun group without a determiner with a nominative reading in the number of the verb; no form
/// directly behind a preposition is one. A form that is also an infinitive is an infinitive when a finite verb follows
/// before any subject („„Danke“ sagen kostet nichts.“). The clause ends at the next punctuation mark. F5c: returns the index
/// of the word that is or opens the subject.
fn subject_behind_verb(words: &[Wd]) -> Option<usize> {
    let verb = words.first()?;
    let may_be_infinitive = verb.an.iter().any(|a| tags::ver_inf(&a.tag));
    let numbers = VerbNumbers::of(verb);
    let (singular, plural) = numbers.third;
    let is_preposition = |word: &Wd| word.an.iter().any(|a| a.tag.starts_with("PRP"));
    for at in 1..words.len() {
        let word = &words[at];
        if may_be_infinitive && clearly_finite(word) {
            return None;
        }
        if !is_preposition(&words[at - 1])
            && (opens_subject(words, at, &numbers)
                || is_name(word)
                || cardinal_subject(words, at, numbers.third))
        {
            return Some(at);
        }
        if let Some((start, readings)) = nominative_group(words, at, 1) {
            if !is_preposition(&words[start - 1])
                && readings
                    .iter()
                    .any(|reading| (reading.plu && plural) || (!reading.plu && singular))
            {
                return Some(start);
            }
        }
    }
    None
}

/// Text eines Tokens (leer bei ungültigen Grenzen).
fn txt<'a>(src: &'a str, t: &Token) -> &'a str {
    src.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Token mit Startoffset `off` (Binärsuche; Tokens sind nach Position sortiert).
fn find_start(tokens: &[Token], off: u32) -> Option<usize> {
    tokens.binary_search_by_key(&off, |t| t.start).ok()
}

/// Token mit Endoffset `off` (Binärsuche; Tokens sind nach Position sortiert).
fn find_end(tokens: &[Token], off: u32) -> Option<usize> {
    tokens.binary_search_by_key(&off, |t| t.end).ok()
}

/// Index des vorherigen Tokens, das kein Leerraum ist.
fn prev_ns(tokens: &[Token], i: usize) -> Option<usize> {
    let mut j = i;
    while j > 0 {
        j -= 1;
        if tokens.get(j)?.kind != TokenKind::Space {
            return Some(j);
        }
    }
    None
}

/// Index des nächsten Tokens, das kein Leerraum ist.
fn next_ns(tokens: &[Token], i: usize) -> Option<usize> {
    let mut j = i.checked_add(1)?;
    while let Some(t) = tokens.get(j) {
        if t.kind != TokenKind::Space {
            return Some(j);
        }
        j += 1;
    }
    None
}
