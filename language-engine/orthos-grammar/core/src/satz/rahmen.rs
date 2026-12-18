// W7.5 Phase 1a: Zugriff auf die Verbrahmen mit frameId (rahmen_daten.rs, generiert aus valenz-eigen.json).
// Binäre Suche nach Lemma; Rahmentokens werden beim Zugriff in Slots übersetzt. Keine Änderung an valenz.rs.
pub use super::rahmen_daten::{Frame, VerbFrame, VERBEN};
use super::typen::maske;

/// Ergänzungsplatz eines Rahmens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Slot {
    Akk,
    Dat,
    Gen,
    Praed,
    VInf,
    ZuInf,
    Dass,
    Ob,
    W,
    /// Präposition (Kleinschreibung) und Kasusmaske.
    Praep(&'static str, u8),
}

pub fn lemma_index(lemma: &str) -> Option<u16> {
    VERBEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .map(|i| i as u16)
}

pub fn frame_from(v: u16, r: u8) -> Option<&'static Frame> {
    VERBEN
        .get(v as usize)
        .and_then(|e| e.rahmen.get(r as usize))
}

pub fn id_text(v: u16, r: u8) -> &'static str {
    frame_from(v, r).map_or("", |x| x.id)
}

pub fn kasus_mask(k: &str) -> u8 {
    match k {
        "nom" => maske::NOM,
        "gen" => maske::GEN,
        "dat" => maske::DAT,
        "akk" => maske::AKK,
        _ => 0,
    }
}

/// Slot eines Rahmentokens; None für unbekannte Tokens.
pub fn slot(tok: &'static str) -> Option<Slot> {
    Some(match tok {
        "akk" => Slot::Akk,
        "dat" => Slot::Dat,
        "gen" => Slot::Gen,
        "präd" => Slot::Praed,
        "vinf" => Slot::VInf,
        "zu-inf" => Slot::ZuInf,
        "dass" => Slot::Dass,
        "ob" => Slot::Ob,
        "w-satz" => Slot::W,
        _ => {
            let (p, k) = tok.strip_prefix("präp:")?.split_once('+')?;
            Slot::Praep(p, kasus_mask(k))
        }
    })
}

/// Pflichtslots und fakultative Slots eines Rahmens.
pub fn slots(r: &'static Frame) -> (Vec<Slot>, Vec<Slot>) {
    (
        r.required.iter().filter_map(|t| slot(t)).collect(),
        r.fak.iter().filter_map(|t| slot(t)).collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn liste_sortiert_und_vollstaendig() {
        assert!(VERBEN.windows(2).all(|w| w[0].lemma < w[1].lemma));
        assert_eq!(VERBEN.len(), 602);
        let n: usize = VERBEN
            .iter()
            .map(|v| v.rahmen.iter().filter(|r| !r.replacement).count())
            .sum();
        assert_eq!(n, 147);
        assert!(
            VERBEN
                .iter()
                .filter(|v| v.rahmen.iter().any(|r| !r.replacement))
                .count()
                == 53
        );
    }

    #[test]
    fn denken_hat_drei_rahmen_mit_frame_id() {
        let i = lemma_index("denken").expect("denken");
        let ids: Vec<&str> = VERBEN[i as usize].rahmen.iter().map(|r| r.id).collect();
        assert_eq!(ids, ["denken.an-akk", "denken.ueber-akk", "denken.dass"]);
        assert!(frame_from(i, 0).is_some_and(|r| r.open && !r.replacement));
        assert_eq!(slot("präp:an+akk"), Some(Slot::Praep("an", maske::AKK)));
    }

    #[test]
    fn replacement_id_for_verben_without_lesarten() {
        let i = lemma_index("wechseln").expect("wechseln");
        assert_eq!(id_text(i, 0), "wechseln#0");
        assert!(frame_from(i, 0).is_some_and(|r| r.replacement && !r.open));
    }
}
