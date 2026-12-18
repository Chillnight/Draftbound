// Adverbial accusative of time, duration, distance and measure ("einen Moment", "jeden Abend", "ein Stück weit", "einen Schritt").
// Such a noun phrase is an adverbial and never a second object, so a pronoun before it keeps its case (Sie nahm mich einen Moment in den Arm).
// Source: Duden-Grammatik, adverbialer Akkusativ (Zeit, Dauer, Maß, Entfernung, Wiederholung); IDS grammis, adverbialer Akkusativ.
// Own work: the nouns are collected by semantic class below; there is no semantic class in the morphology data. A noun of these classes
// is an adverbial regardless of the determiner or adjective in front of it, so the construct is "determiner or adjective + class noun".

/// Units and sections of time (a point or a stretch of time).
const TIME_UNITS: &[&str] = &[
    "sekunde",
    "minute",
    "stunde",
    "viertelstunde",
    "halbstunde",
    "tag",
    "woche",
    "monat",
    "jahr",
    "halbjahr",
    "vierteljahr",
    "quartal",
    "semester",
    "jahrzehnt",
    "jahrhundert",
    "jahrtausend",
    "dekade",
    "millisekunde",
    "sekundenbruchteil",
    "wochenende",
    "feiertag",
    "werktag",
    "ferientag",
    "urlaubstag",
    "arbeitstag",
    "schuljahr",
    "lebensjahr",
];
/// Moments and spans without a fixed unit.
const MOMENTS: &[&str] = &[
    "moment",
    "augenblick",
    "weile",
    "weilchen",
    "zeit",
    "mal",
    "zeitlang",
    "handumdrehen",
    "atemzug",
    "herzschlag",
    "lidschlag",
    "ewigkeit",
    "ewigkeiten",
    "spanne",
    "zeitspanne",
    "zeitraum",
    "stündchen",
    "minütchen",
    "viertelstündchen",
];
/// Parts of the day, seasons, weekdays and months.
const TIME_POINTS: &[&str] = &[
    "morgen",
    "vormittag",
    "mittag",
    "nachmittag",
    "abend",
    "nacht",
    "mitternacht",
    "dämmerung",
    "frühling",
    "sommer",
    "herbst",
    "winter",
    "frühjahr",
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonnabend",
    "sonntag",
    "januar",
    "februar",
    "märz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
];
/// Units of distance and step (a stretch of way as a measure).
const DISTANCE_UNITS: &[&str] = &[
    "schritt",
    "meter",
    "kilometer",
    "zentimeter",
    "millimeter",
    "meile",
    "seemeile",
    "yard",
    "elle",
    "handbreit",
    "fingerbreit",
    "etappe",
    "steinwurf",
    "katzensprung",
    "büchsenschuss",
];
/// Nouns that are an adverbial only before an extent word ("ein Stück weit", "ein Stück weiter"): alone they can be a real object (ein Stück Kuchen).
const EXTENT_NOUNS: &[&str] = &["stück"];
/// Words after an extent noun that make it an adverbial.
const EXTENT_WORDS: &[&str] = &[
    "weit", "weiter", "lang", "voraus", "entfernt", "zurück", "mit", "hinauf", "hinab", "hinunter",
    "hinaus", "entlang",
];

/// True if `noun` (lower case) is a noun of the adverbial accusative; `next` is the lower-case word after it.
pub(crate) fn is_adverbial_accusative_noun(noun: &str, next: Option<&str>) -> bool {
    [TIME_UNITS, MOMENTS, TIME_POINTS, DISTANCE_UNITS]
        .iter()
        .any(|class| class.contains(&noun))
        || (EXTENT_NOUNS.contains(&noun) && next.is_some_and(|word| EXTENT_WORDS.contains(&word)))
}
