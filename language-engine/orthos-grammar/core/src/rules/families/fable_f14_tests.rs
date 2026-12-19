// F14-K (release F14\FREIGABE-STUFE-A.md; plans F14\STUFE-A3-KERN.md over STUFE-A2-KERN.md): OG-DE-KOMMA-0006 version 5 (Z4: the seven
// voice verbs report at error/certain where the full-verb branch reports) and OG-DE-KOMMA-0004 version 5 (X7: the question-word clause behind
// a subject pronoun and behind seven added verbs, with the conditions (a), (b), (c) of the plan and the wider form of (c), release decision
// 1). Every sentence is a row of the plan file plan-f14-kern-a3.tsv; its id stands beside it. All sentences are synthetic; the only names
// are the placeholders „Herr Muster“ and „Frau Muster“. "Red" names what the kernel before F14 reported; a test named "stay" or "stays" was
// green before its step as well.
use super::silent_support::{product_findings, Reported};
use crate::contract::{Certainty, Kind};
use crate::rules::RULES;

const KOMMA_0006: &str = "OG-DE-KOMMA-0006";
const KOMMA_0004: &str = "OG-DE-KOMMA-0004";
const KOMMA_0005: &str = "OG-DE-KOMMA-0005";

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// The two comma rules with a new version; OG-DE-KOMMA-0041 keeps its version (the „wie“ points stay with it, no protected pin moves).
#[test]
fn f14_versions_of_the_two_comma_rules() {
    assert_eq!(version(KOMMA_0006), 5);
    assert_eq!(version(KOMMA_0004), 5);
    assert_eq!(version("OG-DE-KOMMA-0041"), 1);
}

/// The rule gives no finding for any of the rows.
fn assert_silent(rule: &str, rows: &[(&str, &str)]) {
    for (id, text) in rows {
        assert_eq!(
            product_findings(text, rule),
            Vec::<Reported>::new(),
            "{rule} {id}: {text}"
        );
    }
}

/// The rule gives exactly one finding of this kind and certainty on the row, with the structure and the comma inserted behind the marked
/// token as its one value.
fn assert_comma(
    rule: &str,
    id: &str,
    text: &str,
    (kind, certainty): (Kind, Certainty),
    structure: &str,
) {
    let found = product_findings(text, rule);
    let one = found.len() == 1
        && found[0].kind == kind
        && found[0].certainty == certainty
        && found[0].structure == structure
        && found[0].values == vec![format!("{},", found[0].marked)];
    assert!(one, "{rule} {id}: {text}: {found:?}");
}

// ---------------------------------------------------------------- Z4, OG-DE-KOMMA-0006: the seven voice verbs

const CERTAIN: (Kind, Certainty) = (Kind::Error, Certainty::Certain);
const LIKELY: (Kind, Certainty) = (Kind::Error, Certainty::Likely);

/// Red before (error/likely, its value never applied by a click): `raunen`, `stammeln`, `zischen`, `hauchen`, `knurren`, `brummen` and
/// `lachen` keep every condition of the full-verb branch (a subject directly behind the verb, the F5b/F5c attribution) and report there
/// at error/certain, as the verbs of the list do (RW 2024 § 79 E1 (2); § 79 (1) names „lächelte“). The named price of release section 4
/// (1): the quotation as the subject behind a mark with a group whose nominative equals its accusative (Z4R01, Z4-16, Z4-G13, Z4-19).
#[test]
fn f14_z4_voice_verbs_certain_where_the_full_verb_branch_reports() {
    for (id, text) in [
        ("Z3-04", "„Ich wollte nur sa-“ stammelte er."),
        ("Z4-01", "„Steh auf!“ brummte er."),
        ("Z4-02", "„Mutter!“ stammelte der Bauer."),
        ("Z4-03", "„Wird es gehen?“ raunte er."),
        ("Z4-04", "„Ruhe!“ zischte sie."),
        ("Z4-10", "„Ha!“ lachte das ganze Dorf."),
        ("Z4-22", "„Mutter …“ stammelte der Bauer."),
        ("Z4-24", "„Na und?“ brummten die Alten im Hof."),
        ("Z4-G01", "Er stand auf. „Steh auf!“ brummte er."),
        ("Z4-G02", "„Steh auf!“ brummte er und ging."),
        ("Z4-G06", "„Ha!“ lachten die Kinder."),
        ("Z4-G08", "»Ruhe!« zischte sie."),
        ("Z4-G09", "„Hm …“ brummte er leise."),
        ("Z4-G17", "„Nein!“ stammelte Frau Muster."),
        ("Z4E01", "„Ha!“ lachten die Kinder."),
        ("Z4E10", "»Raus!« knurrte der Wirt."),
        ("Z4E11", "«Raus!» knurrte der Wirt."),
        ("Z4E14", "„Ich weiß nicht …“ stammelte er."),
        ("Z4E17", "Er stand auf. „Ha!“ lachte er."),
        ("LZ4E01", "„Das wird heute nichts mehr“ brummte er."),
        ("LZ4E03", "„Still jetzt!“ zischte sie."),
        ("LZ4E04", "„Geh endlich!“ zischt die Nachbarin."),
        ("LZ4E05", "„Hört bloß auf!“ lachten die Kinder."),
        ("LZ4E08", "„Ich … ich weiß es nicht“ stammelte Herr Muster."),
        ("LZ4E09", "„Bleib noch“ hauchte sie ihm ins Ohr."),
        ("A2Z4E03", "„Komm schnell“ raunt Frau Muster."),
        ("A2Z4E04", "„Das ist nicht wahr“ lachst du."),
        ("A2Z4E07", "„Ha!“ lacht er."),
        ("A2Z4E08", "„Bleib da“ raunt sie ihm zu."),
        ("A2Z4E12", "„Wohin?“ stammeln die Kinder."),
        ("A2Z4E13", "„Psst …“ haucht sie."),
        ("A2Z4E15", "„Ich weiß nicht“ stammelst du."),
        ("A2Z4E16", "„Bleib da“ raunte sie."),
        ("A2Z4E17", "„Komm her“ raunt ihr der Fremde zu."),
        ("G2Z4E02", "„Lauf!“ lachen beide."),
        ("G2Z4E03", "„Na warte“ knurrst du."),
        ("G2Z4E04", "„Ich hab es!“ lacht er auf."),
        ("G2Z4E07", "„Wie bitte?“ lacht Frau Muster laut auf."),
        ("G2Z4E08", "„Gleich …“ stammelt der Junge verlegen."),
        ("G2Z4E11", "„Nein …“ hauchst du."),
        ("G2Z4E12", "„Aus!“ knurrt jeder im Saal."),
        ("G2Z4E15", "„Nicht so laut!“ zischte der Pfarrer."),
        // the two rows with „lachen“ of F13's f13_full_verb_carrier_needs_the_comma (error/likely in F13)
        ("F13", "„Komm her“ lachte er."),
        ("F13", "„Komm bald wieder!“ lachte sie."),
        // the named price (release section 4 (1))
        ("Z4R01", "„Ha!“ lachte das helle Lachen."),
        ("Z4-16", "„Nein!“ lachte das helle Lachen."),
        ("Z4-G13", "„Ha!“ lachte das helle Lachen."),
        ("Z4-19", "„Jetzt!“ zischte die Lunte."),
    ] {
        assert_comma(KOMMA_0006, id, text, CERTAIN, "carrier-after-quote");
    }
}

/// Green before and after: where the full-verb branch is silent, the seven verbs are silent too: the quotation as a constituent (subject or
/// object of the verb, an infinitive, a negated saying, the generic „man“), a subject not directly behind the verb, a determiner group
/// behind a word, a verb group; and the comma written (the place is right).
#[test]
fn f14_z4_full_verb_conditions_stay() {
    assert_silent(
        KOMMA_0006,
        &[
            ("Z4R02", "„Ruhe“ hauchte neues Leben in den Saal."),
            ("Z4R03", "„Mut“ hauchte ihm neue Kraft ein."),
            ("Z4R04", "„Leben“ hauchte der Szene neuen Glanz ein."),
            ("Z4R05", "„Hm“ brummen ist unhöflich."),
            ("Z4R06", "„Ha“ lachen kann jeder."),
            ("Z4R07", "„Pst“ zischen gehört sich nicht."),
            ("Z4R08", "„Gift“ zischte die Schlange nicht."),
            ("Z4R09", "„Willkommen“ lachte von jedem Plakat."),
            ("Z4R10", "„Schluss“ zischte zwischen seinen Zähnen hervor."),
            (
                "Z4R11",
                "„Frieden“ hauchte der ganzen Stadt neue Hoffnung ein.",
            ),
            ("Z4R12", "„Freiheit“ hauchte den Gefangenen Mut ein."),
            ("Z4R13", "„Hm“ brummte er nicht, er schrie es."),
            ("LZ4R01", "„Ruhe!“ Knurrend ging der Hund davon."),
            ("LZ4R02", "„Aufbruch“ haucht der Truppe neues Leben ein."),
            ("LZ4R03", "„Aufbruch“ hauchte der Truppe neues Leben ein."),
            ("LZ4R04", "„Heimat“ raunt jedem Wanderer etwas anderes zu."),
            (
                "LZ4R05",
                "„Willkommen“ lacht einem von jedem Plakat entgegen.",
            ),
            ("LZ4R06", "„Später“ brummt bei ihm selten Zustimmung."),
            ("LZ4C02", "„Na endlich“ hatte der Wirt geknurrt."),
            (
                "A2Z4R01",
                "„Vielleicht“ haucht dem Satz einen Rest Hoffnung ein.",
            ),
            ("A2Z4R02", "„Sommer“ haucht der müden Stadt neue Kraft ein."),
            ("A2Z4R03", "„Leben“ hauchten die Worte dem alten Plan ein."),
            (
                "A2Z4R04",
                "„Abschied“ raunt jedem Reisenden eine leise Mahnung zu.",
            ),
            (
                "A2Z4R05",
                "„Willkommen“ lacht den Gästen aus jedem Fenster entgegen.",
            ),
            ("A2Z4R06", "„Danke“ lachst du nicht einfach weg."),
            ("A2Z4R07", "„Nein“ lacht man nicht einfach weg."),
            ("A2Z4R08", "„Mut“ haucht den Leuten neue Zuversicht ein."),
            ("A2Z4R09", "„Bald“ haucht dem Warten ein Ende ein."),
            ("A2Z4R10", "„Hurra“ lacht aus jeder Zeile des Briefes."),
            (
                "A2Z4R11",
                "„Achtung“ zischt in roten Buchstaben über die Anzeige.",
            ),
            (
                "A2Z4R12",
                "„Frieden“ raunt dem Tal ein leises Versprechen zu.",
            ),
            ("A2Z4R13", "„Geduld“ knurrt man nicht."),
            ("A2Z4R14", "„Freiheit“ haucht ihr neuen Atem ein."),
            ("A2Z4E01", "„Lass mich in Ruhe“ brummt der Alte."),
            ("A2Z4E02", "„Weg da“ zischt die Frau am Tor."),
            ("A2Z4E05", "„Gute Nacht“ hauchten die Kinder."),
            ("A2Z4E06", "„Raus hier“ knurrten die Wachen."),
            ("A2Z4E09", "„Feigling“ lacht ihn der Junge aus."),
            ("A2Z4E10", "„Schon gut“ brummten die Männer."),
            ("A2Z4E11", "„Gleich“ zischt der Kellner und eilt davon."),
            ("A2Z4E14", "Er drehte sich um. „Später“ knurrt der Wirt."),
            ("A2Z4E18", "„Weiter“ knurrt hinter ihm der Hund."),
            ("A2Z4E19", "„Genug“ brummen beide Brüder."),
            ("G2Z4R01", "„Der Wachhund“ knurrt die Nachbarin an."),
            ("G2Z4R02", "„Die Kleine“ zischt das fremde Kind an."),
            ("G2Z4R03", "„Der Riese“ knurrte jeden Fremden an."),
            ("G2Z4R04", "„Feuer“ zischt wie ein Pfeil über den Platz."),
            ("G2Z4R05", "„Ruhe“ raunt wie ein Echo durch die Gänge."),
            ("G2Z4R06", "„Psst“ zischt ihr den Kindern nicht zu."),
            ("G2Z4R07", "„Gute Besserung“ lacht ihn von jeder Karte an."),
            ("G2Z4R08", "„Morgen“ brummst du mir nicht wieder."),
            (
                "G2Z4R09",
                "„Achtung“ knurrt bedrohlich aus dem Lautsprecher.",
            ),
            (
                "G2Z4R10",
                "„Der Laster“ brummt jeden Morgen den Hang hinauf.",
            ),
            ("G2Z4R11", "„Die Graue“ zischt die Katze von nebenan an."),
            ("G2Z4R12", "„Der Bär“ brummt die Leute im Zoo an."),
            ("G2Z4E01", "„Ruhig, Kleiner“ raunt ihm Herr Muster zu."),
            ("G2Z4E05", "„Bitte“ hauchen die beiden Frauen."),
            ("G2Z4E06", "„Schnell weg“ zischten beide Diebe."),
            ("G2Z4E09", "Er nickte. „Weiter“ brummt da der Kapitän."),
            ("G2Z4E10", "„Raus“ zischt die Alte und schlägt die Tür zu."),
            ("G2Z4E13", "„Pass auf!“ raunten mir die Wachen zu."),
            ("G2Z4E14", "„Schon gut“ brummt ihr."),
            // the comma written
            ("Z4-23", "„Steh auf!“, brummte er."),
            ("Z4-G05", "„Steh auf!“, brummte er."),
            ("LZ4C01", "„Das wird heute nichts mehr“, brummte er."),
        ],
    );
}

// ---------------------------------------------------------------- X7, OG-DE-KOMMA-0004: the question-word clause

/// Red before (silent): a question word of a clause behind a verb of the class or of the seven added verbs (`sehen`, `hören`, `merken`,
/// `bemerken`, `vergessen`, `entscheiden`, `erinnern`), with a subject pronoun directly behind the finite verb passed over in the window of
/// three words; also in speech (RW 2024 § 73 E1). A likely error at the word before the question word. With the comma written: silent.
#[test]
fn f14_x7_new_branches() {
    for (id, text) in [
        ("X7-01", "Weiß er wo sie wohnt?"),
        ("X7-02", "Wisst ihr wo sie wohnt?"),
        ("X7-03", "Weiß man wer das war?"),
        ("X7-04", "Fragst du dich wo sie wohnt?"),
        ("X7-05", "Weiß ich wo er wohnt?"),
        ("X7-12", "Weißt du was das soll?"),
        ("X7-13", "Weißt du was ich meine?"),
        ("X7-14", "Hast du gehört was der Wirt rief?"),
        ("X7-15", "Verstehst du warum er schweigt?"),
        ("X7-17", "Ich habe gesehen wer das war."),
        ("X7-18", "Er hat bemerkt wer vorhin anrief."),
        ("X7-20", "Dann weißt du wo er wohnt."),
        ("X7-21", "Das weiß ich wo er wohnt."),
        ("X7-24", "Siehst du nicht wer dort steht?"),
        ("X7-28", "Weißt du wo er wohnt?"),
        ("X7-29", "Merkst du wie kalt es wird?"),
        ("X7-30", "Vergisst du nie wo du warst?"),
        ("X7-R32", "Siehst du wie schön das ist?"),
        ("X7-R33", "Hörst du wen er meint?"),
        ("X7-R34", "Siehst du wo hinten das Licht brennt?"),
        ("X7-G01", "Er zögerte. Weißt du wo er wohnt?"),
        ("X7-G03", "Hast du gesehen wo er wohnt?"),
        ("X7-G07", "„Weißt du wo er wohnt?“, fragte sie."),
        ("X7-G08", "Morgen weißt du wo er wohnt."),
        ("X7-G11", "Fragt ihr euch wer das war?"),
        ("X7-G13", "Siehst du wie das Wasser steigt?"),
        ("X7E01", "Weißt du auch nicht wo er wohnt?"),
        ("X7E06", "Siehst du nicht wie er leidet?"),
        ("X7E07", "Hörst du wie der Wind heult?"),
        ("X7E08", "Erinnerst du dich wann er kam?"),
        ("X7E11", "„Weißt du wo er wohnt?“ fragte sie."),
        ("X7E15", "Vergiss nie wo du herkommst."),
        ("X7E16", "Weißt du wie spät es ist?"),
        ("X7E17", "»Weißt du wo er wohnt?«"),
        ("X7E19", "Er lachte. Merkst du wie kalt es wird?"),
        ("LX7E01", "Weißt du wo der zweite Schlüssel liegt?"),
        ("LX7E02", "Siehst du wie der Nebel über das Feld zieht?"),
        ("LX7E06", "Kannst du dich erinnern wo wir geparkt haben?"),
        (
            "LX7E07",
            "„Siehst du wo das Licht herkommt?“, fragte Frau Muster.",
        ),
        ("LX7E08", "Da sah er wie sich die Tür langsam öffnete."),
        (
            "LX7E09",
            "Als er aufsah, merkte er wie still es geworden war.",
        ),
        ("A2X7E07", "Merkst du wie still es ist?"),
        ("A2X7E08", "Weißt du nicht wo er wohnt?"),
        ("A2X7E09", "Weißt du auch nicht wo er wohnt?"),
        ("A2X7E10", "Als er heimkam, merkte er wie spät es war."),
        ("A2X7E11", "Siehst du nicht wie sie leidet?"),
        ("A2X7E14", "Hörst du wie der Regen fällt?"),
        ("A2X7W02", "Weißt du doch schon wo der Schlüssel hängt?"),
        ("A2X7W04", "Weißt du schon wann der Bus fährt?"),
        ("A2X7P01", "Hörst du was sie sagen?"),
        ("A2X7P02", "Siehst du wo wir wohnen?"),
        ("A2X7P03", "Sie hörte genau was wir planen."),
        ("A2X7S05", "Weißt du wann der Kurs beginnt?"),
        ("G2X7E07", "Weiß er wie man das macht?"),
        ("G2X7E08", "Siehst du wie man das macht?"),
        ("G2X7E13", "Merkt ihr nicht wie spät es ist?"),
        ("G2X7E14", "Vergesst ihr nie wo ihr herkommt?"),
        ("G2X7E16", "Ich hörte wie die Tür ins Schloss fiel."),
        ("A3X7E01", "Merkst du wie Herr und Frau Muster tanzen?"),
        ("A3X7E02", "Vergiss nicht wie alt und krank er war!"),
        ("A3X7E03", "Ich sehe wie müde und blass du bist."),
        ("A3X7E04", "Hörst du wie laut und wild der Sturm tobt?"),
    ] {
        assert_comma(KOMMA_0004, id, text, LIKELY, "interrogative");
    }
    assert_silent(
        KOMMA_0004,
        &[
            ("X7-R26", "Weißt du, was ich meine?"),
            ("X7-G04", "Weißt du, wo er wohnt?"),
            ("LX7C01", "Weißt du, wo der zweite Schlüssel liegt?"),
            ("LX7C02", "Siehst du, wie der Nebel über das Feld zieht?"),
            ("A3X7C01", "Merkst du, wie Herr und Frau Muster tanzen?"),
            ("A3X7C02", "Ich sehe, wie müde und blass du bist."),
        ],
    );
}

/// Silent before; red with conditions (a) and (b) alone: where the finite word of the clause stands directly behind a coordinator, or the
/// clause opens with one (release decision 1), the question word is a pronoun of the main clause and the coordinator joins its predicates
/// or its main clauses (RW 2024 § 71: no comma between parts joined by „und“, „oder“; § 71 E2: before „aber“ the comma stands before it).
/// Neither OG-DE-KOMMA-0004 nor OG-DE-KOMMA-0005 reports.
#[test]
fn f14_x7_coordinator_before_the_finite_word() {
    let rows = [
        ("G2X7R10", "Er sah was und erschrak."),
        ("G2X7R11", "Sie hörte was Lautes und zuckte."),
        ("G2X7R12", "Ich merkte was und schwieg."),
        ("G2X7R13", "Er sah wie ein Gespenst aus und zitterte."),
        ("G2X7R14", "Sie hörte wie gebannt zu und nickte."),
        ("G2X7R15", "Da sah er wie ein Sieger aus und lachte."),
        ("G2X7R16", "Er vergaß wie immer alles und lachte."),
        ("G3X7R04", "Da zeigte er wie ein Kind auf und lachte."),
        ("A3X7R06", "Er sah was oder träumte."),
        ("A3X7R07", "Sie merkte was, aber schwieg."),
        ("A3X7R08", "Es regnete, und er sah was und erschrak."),
        ("A3X7R09", "Als es klingelte, hörte sie was und lachte."),
        // the wider form of release decision 1: the clause opens with the coordinator
        ("A3X7R01", "Er sah was und er erschrak."),
        ("A3X7R02", "Ich merkte was und ich schwieg."),
        ("A3X7R03", "Sie hörte was und das Kind weinte."),
        ("A3X7R05", "Da sah er wen und er nickte."),
    ];
    assert_silent(KOMMA_0004, &rows);
    assert_silent(KOMMA_0005, &rows);
}

/// Green before and after: behind `sehen` and `hören` a bare infinitive is no clause of its own (an AcI; RW 2024 § 73 E1 needs the
/// zu-infinitive for an infinitive clause): only a clearly finite clause end or a nominative personal pronoun at the clause start carries;
/// a question word that is a pronoun or a comparison particle of the main clause stays silent. The named price of release section 4 (2): a
/// plural verb behind a group (A2X7E01, A2X7E02, A2X7E04, G2X7E01 to G2X7E03, G2X7E11) stays unreported.
#[test]
fn f14_x7_no_infinitive_construction() {
    let rows = [
        ("X7R01", "Hörst du was im Keller knacken?"),
        ("X7R02", "Siehst du wen am Fenster stehen?"),
        ("X7R03", "Er sah was am Himmel blinken."),
        ("X7R04", "Hörst du wen rufen?"),
        ("X7R05", "Ich hörte wen an die Tür klopfen."),
        ("X7R06", "Sie sah wen über die Straße laufen."),
        ("X7R07", "Hörst du wen singen und lachen?"),
        ("X7R08", "Er hörte wen leise weinen."),
        ("X7R09", "Sie sah was Rotes im Gras liegen."),
        ("X7R10", "Er stand still. Hörst du was rascheln?"),
        ("X7R11", "„Siehst du wen kommen?“, fragte sie."),
        ("X7R12", "»Hörst du was knistern?«"),
        ("LX7R01", "Wir sahen wie jeden Morgen die Sonne aufgehen."),
        (
            "LX7R02",
            "Er hörte wie durch Watte die Stimmen näherkommen.",
        ),
        (
            "LX7R03",
            "Sie sah wie im Traum die Türme der Stadt auftauchen.",
        ),
        ("LX7R04", "Du siehst wie immer bezaubernd aus."),
        ("LX7R05", "Er sah wie gebannt auf das Wasser."),
        ("LX7R06", "Sie hörte wie erstarrt dem Lärm zu."),
        ("LX7R07", "Ich merke was."),
        ("LX7R08", "Sie sahen wie Geschwister aus."),
        ("LX7R09", "Hörst du wen kommen?"),
        ("LX7R10", "Ich sehe was kommen."),
        ("LX7R11", "Wir hörten wie gesagt nur den Wind pfeifen."),
        ("LX7R12", "Siehst du die Kinder dort drüben spielen?"),
        ("LX7R13", "Er merkte wie so oft nichts."),
        ("LX7R14", "Man sah wie durch Glas die Fische schwimmen."),
        ("A2X7R01", "Siehst du was im Wasser glänzen?"),
        ("A2X7R02", "Ich höre wen im Flur husten."),
        ("A2X7R03", "Hörst du was am Dach klopfen?"),
        ("A2X7R04", "Sie sah wen hinter dem Zaun winken."),
        ("A2X7R05", "Wir hörten was unter dem Boden kratzen."),
        ("A2X7R06", "Er sah wie im Nebel die Lichter verschwinden."),
        (
            "A2X7R07",
            "Sie hörte wie aus weiter Ferne die Glocken läuten.",
        ),
        ("A2X7R08", "Ich sah wie jeden Abend die Boote einlaufen."),
        (
            "A2X7R09",
            "Man hörte wie durch eine Wand die Nachbarn streiten.",
        ),
        ("A2X7R10", "Siehst du wen dort drüben warten?"),
        ("A2X7R11", "Er hörte was in der Küche zischen."),
        (
            "A2X7R12",
            "Sie sah wie in einem Spiegel die Wolken vorbeiziehen.",
        ),
        (
            "A2X7R13",
            "„Hörst du was im Ofen knistern?“, fragte Frau Muster.",
        ),
        ("A2X7R14", "Er stand auf. Siehst du was am Ufer treiben?"),
        ("A2X7P04", "Ich sah sie wie Kinder spielen."),
        ("A2X7P05", "Hörst du es wie Regen rauschen?"),
        ("G2X7R05", "Hörst du wo Wasser tropfen?"),
        ("G2X7R06", "Wir sahen wie erwartet die Sonne untergehen."),
        ("G2X7R07", "Sie sah wie von selbst die Tür aufgehen."),
        ("G2X7R08", "Er hörte wie befürchtet den Hund bellen."),
        ("G2X7R09", "Hört ihr wen im Garten pfeifen?"),
        // the named price (release section 4 (2))
        ("A2X7E01", "Siehst du wie die Kinder spielen?"),
        ("A2X7E02", "Hörst du wo die Hunde bellen?"),
        ("A2X7E04", "Hörst du was die Leute sagen?"),
        ("G2X7E01", "Hast du gesehen wie die Kinder spielen?"),
        ("G2X7E02", "Er hatte gehört wo die Gänse brüten."),
        ("G2X7E03", "Hören Sie wo die Glocken läuten?"),
        (
            "G2X7E11",
            "„Siehst du wie die Boote schaukeln?“, fragte sie.",
        ),
    ];
    assert_silent(KOMMA_0004, &rows);
    assert_silent(KOMMA_0005, &rows);
}

/// Green before and after: the comma points other rules hold today keep them, and OG-DE-KOMMA-0004 gives nothing there: the hint of
/// OG-DE-KOMMA-0041 at a „wie“ point outside speech, with its value (condition (b) of the plan), the kernel's D1 rule DB-DE-COMMA-0004 and
/// OG-DE-KOMMA-0019 (error/certain).
#[test]
fn f14_x7_points_of_other_rules_stay() {
    let one = |rule: &str, id: &str, text: &str, kind: Kind, certainty: Certainty| {
        let found = product_findings(text, rule);
        let held = found.len() == 1
            && found[0].kind == kind
            && found[0].certainty == certainty
            && found[0].values == vec![format!("{},", found[0].marked)];
        assert!(held, "{rule} {id}: {text}: {found:?}");
        assert_silent(KOMMA_0004, &[(id, text)]);
    };
    for (id, text) in [
        ("X7-09", "Siehst du wie er lacht?"),
        ("X7-10", "Hörst du wie es regnet?"),
        ("A2X7E06", "Sie hörte wie er leise lachte."),
        ("A2X7E12", "Er hörte wie sie die Tür schloss."),
        ("LX7E10", "Er sah wie sie lachte und hörte wie sie sang."),
        ("G2X7E09", "Hörst du wie sie rufen?"),
    ] {
        one("OG-DE-KOMMA-0041", id, text, Kind::Hint, Certainty::Likely);
    }
    for (id, text) in [
        ("LX7E03", "Ich habe vergessen wann der Zug abfährt."),
        ("A2X7S03", "Er sah nicht warum sie weinte."),
        ("A2X7S04", "Sie vergaß wann der Kurs begann."),
    ] {
        one(
            "DB-DE-COMMA-0004",
            id,
            text,
            Kind::Error,
            Certainty::Certain,
        );
    }
    for (id, text) in [
        ("X7E10", "Er fragte sich wo sie war."),
        ("X7E12", "Hast du vergessen wo du wohnst?"),
        ("LX7E04", "Er merkte nicht wie spät es schon war."),
        ("A2X7E03", "Er sah wohin die Vögel flogen."),
        ("A2X7E13", "Ich sehe wie du dich freust."),
        ("A2X7S01", "Er sah wie sie die Hand hob."),
        ("A2X7S02", "Ich merkte wie er zögerte."),
        ("G2X7E06", "Wir werden sehen wer zuerst ankommt."),
        ("G2X7E15", "Er erinnerte sich wie alles begann."),
        ("A3X7E05", "Ich habe vergessen wo er wohnen will."),
    ] {
        one(
            "OG-DE-KOMMA-0019",
            id,
            text,
            Kind::Error,
            Certainty::Certain,
        );
    }
}
