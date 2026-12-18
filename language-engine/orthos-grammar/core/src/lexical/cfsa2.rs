// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. CFSA2-Leser (Morfologik, Version 0xC6).
// Abbild von createCfsa2Reader() in language-engine/morphology-fsa.mjs: gleiche Arc-Dekodierung, gleiche
// Tiefensuche in Arc-Reihenfolge, damit Reihenfolge und Abschneiden bei `limit` identisch zur JS-Referenz sind.
// Nur Lesen. Jeder Zugriff außerhalb der Daten liefert 0; jede Schleife schreitet voran oder endet, daher
// keine Endlosschleife bei beschädigten Daten. Keine Panik-Pfade.
// Komplexität: visit() O(p * a + k * L + Arcs der besuchten Teilbäume), p = Präfixlänge, a = Arcs je Knoten,
// k = limit, L = Tiefe (durch MAX_PATH begrenzt). Ein Eintrag wird nur über den Rückruf übergeben (keine Kopie je Eintrag).

const MAGIC: [u8; 4] = [0x5c, 0x66, 0x73, 0x61];
const CFSA2: u8 = 0xc6;
const BIT_TARGET_NEXT: u8 = 1 << 7;
const BIT_LAST_ARC: u8 = 1 << 6;
const BIT_FINAL_ARC: u8 = 1 << 5;
const LABEL_INDEX_MASK: u8 = (1 << 5) - 1;
const FLAG_NUMBERS: u16 = 1 << 8;
/// Sicherheitsgrenze der Rekursionstiefe. Gültige Wörterbücher bleiben weit darunter (Wörter ≤ 80 Einheiten).
const MAX_PATH: usize = 1024;

/// PERF-1b: Plätze des Zwischenspeichers der Bogensuche (direkt abgebildet, fester Umfang; siehe bogen_suche).
const BOGEN_MEMO_PLAETZE: usize = 4096;

pub struct Cfsa2 {
    /// Gesamte Datei inklusive Kopf; dauerhaft im Besitz des Lesers.
    data: Vec<u8>,
    /// Beginn der Arc-Daten (8 + Größe der Labelzuordnung).
    arcs_off: usize,
    /// Labelzuordnung (Kopie der Kopfbytes 8 .. 8 + mappingSize).
    mapping: Vec<u8>,
    /// Wurzelknoten (0 = leer).
    root: usize,
    /// OPT-1: erster Bogen des Wurzelknotens je Label (0 = keiner); entspricht arc_for(root, label) ohne Suche.
    wurzel_bogen: Vec<usize>,
    /// PERF-1b: Zwischenspeicher der Bogensuche (Schlüssel Knoten und Label, Wert Bogen). Er enthält nur Ergebnisse der reinen
    /// Funktion arc_for auf den unveränderlichen Daten; ein Treffer liefert dasselbe wie die Suche.
    bogen_memo: std::cell::RefCell<Vec<(u64, usize)>>,
}

impl Cfsa2 {
    /// Prüft den Kopf wie die JS-Quelle (Magie, Version, Flag NUMBERS, Größe der Labelzuordnung).
    pub fn new(data: Vec<u8>) -> Result<Cfsa2, &'static str> {
        if data.len() < 8 {
            return Err("kopf");
        }
        if data[0..4] != MAGIC {
            return Err("magie");
        }
        if data[4] != CFSA2 {
            return Err("version");
        }
        let flags = ((data[5] as u16) << 8) | data[6] as u16;
        if flags & FLAG_NUMBERS != 0 {
            return Err("numbers");
        }
        let mapping_size = data[7] as usize;
        let arcs_off = 8 + mapping_size;
        if arcs_off > data.len() {
            return Err("zuordnung");
        }
        let mapping = data[8..arcs_off].to_vec();
        let mut fsa = Cfsa2 {
            data,
            arcs_off,
            mapping,
            root: 0,
            wurzel_bogen: Vec::new(),
            bogen_memo: std::cell::RefCell::new(vec![(u64::MAX, 0); BOGEN_MEMO_PLAETZE]),
        };
        fsa.root = fsa.destination(0);
        fsa.wurzel_bogen = fsa.wurzel_tabelle();
        Ok(fsa)
    }

    /// OPT-1: Tabelle des Wurzelknotens: für jedes Label der erste Bogen, den arc_for(root, label) fände (gleiche Iterationsfolge).
    fn wurzel_tabelle(&self) -> Vec<usize> {
        let mut t = vec![0usize; 256];
        let mut arc = self.root;
        while arc != 0 {
            let l = self.label(arc) as usize;
            if t[l] == 0 {
                t[l] = arc;
            }
            arc = self.next_arc(arc);
        }
        t
    }

    fn arcs_len(&self) -> usize {
        self.data.len().saturating_sub(self.arcs_off)
    }

    /// Byte an Arc-Position; außerhalb der Daten 0.
    fn byte(&self, arc: usize) -> u8 {
        self.arcs_off
            .checked_add(arc)
            .and_then(|i| self.data.get(i))
            .copied()
            .unwrap_or(0)
    }

    /// Label eines Arcs: indexiert aus der Zuordnung, sonst das explizite Byte nach dem Flag.
    fn label(&self, arc: usize) -> u8 {
        let index = (self.byte(arc) & LABEL_INDEX_MASK) as usize;
        if index > 0 {
            self.mapping.get(index).copied().unwrap_or(0)
        } else {
            self.byte(arc.wrapping_add(1))
        }
    }

    fn is_last(&self, arc: usize) -> bool {
        self.byte(arc) & BIT_LAST_ARC != 0
    }

    fn is_final(&self, arc: usize) -> bool {
        self.byte(arc) & BIT_FINAL_ARC != 0
    }

    /// LEB128-artige Ganzzahl (JS readVInt, Ergebnis als vorzeichenlose 32-Bit-Zahl).
    fn read_vint(&self, mut off: usize) -> usize {
        let mut b = self.byte(off);
        let mut value: u32 = (b & 0x7f) as u32;
        let mut shift: u32 = 7;
        while b & 0x80 != 0 {
            off = off.wrapping_add(1);
            b = self.byte(off);
            value |= ((b & 0x7f) as u32).wrapping_shl(shift);
            shift = shift.wrapping_add(7);
        }
        value as usize
    }

    fn skip_vint(&self, mut off: usize) -> usize {
        loop {
            let b = self.byte(off);
            off = off.wrapping_add(1);
            if b & 0x80 == 0 {
                return off;
            }
        }
    }

    /// Offset des folgenden Arcs (JS skipArc).
    fn skip_arc(&self, off: usize) -> usize {
        let flag = self.byte(off);
        let mut o = off.wrapping_add(1);
        if flag & LABEL_INDEX_MASK == 0 {
            o = o.wrapping_add(1);
        }
        if flag & BIT_TARGET_NEXT == 0 {
            o = self.skip_vint(o);
        }
        o
    }

    /// Nächster Arc des Knotens; 0 am Ende des Knotens oder außerhalb der Daten.
    fn next_arc(&self, arc: usize) -> usize {
        if arc >= self.arcs_len() || self.is_last(arc) {
            0
        } else {
            self.skip_arc(arc)
        }
    }

    /// Zielknoten eines Arcs (0 = Endzustand ohne Ausgang), JS destination().
    fn destination(&self, arc: usize) -> usize {
        if self.byte(arc) & BIT_TARGET_NEXT != 0 {
            let mut a = arc;
            while !self.is_last(a) {
                a = self.next_arc(a);
                if a == 0 {
                    return 0;
                }
            }
            self.skip_arc(a)
        } else {
            let mut off = arc.wrapping_add(1);
            if self.byte(arc) & LABEL_INDEX_MASK == 0 {
                off = off.wrapping_add(1);
            }
            self.read_vint(off)
        }
    }

    /// PERF-1b: Bogensuche wie arc_for, mit einem direkt abgebildeten Zwischenspeicher je (Knoten, Label). Die Daten sind
    /// unveränderlich, daher ist ein Treffer dasselbe Ergebnis wie die Suche; ein Fehlgriff ersetzt den Platz. Der Umfang ist fest.
    fn bogen_suche(&self, node: usize, value: u8) -> usize {
        let key = ((node as u64) << 8) | value as u64;
        let place = (node.wrapping_mul(0x9E37_79B9) ^ (value as usize).wrapping_mul(0x85EB_CA6B))
            >> 3
            & (BOGEN_MEMO_PLAETZE - 1);
        if let Some(&(k, arc)) = self.bogen_memo.borrow().get(place) {
            if k == key {
                return arc;
            }
        }
        let arc = self.arc_for(node, value);
        if let Some(entry) = self.bogen_memo.borrow_mut().get_mut(place) {
            *entry = (key, arc);
        }
        arc
    }

    /// Erster Arc mit dem Label `value` ab `node`; 0, wenn keiner existiert.
    fn arc_for(&self, node: usize, value: u8) -> usize {
        let mut arc = node;
        while arc != 0 {
            if self.label(arc) == value {
                return arc;
            }
            arc = self.next_arc(arc);
        }
        0
    }

    /// Ruft `out` für jede vollständige Folge auf, die mit `prefix` beginnt, in Tiefensuchreihenfolge, höchstens
    /// `limit`-mal (JS completions()). Rückgabe: Anzahl der Treffer. `out` erhält die Restfolge nach dem Präfix.
    pub fn visit(&self, prefix: &[u8], limit: usize, out: &mut dyn FnMut(&[u8])) -> usize {
        let mut node = self.root;
        for (n, &b) in prefix.iter().enumerate() {
            // OPT-1: der erste Schritt startet am Wurzelknoten und nutzt die Tabelle; sonst wie bisher.
            let arc = if n == 0 {
                self.wurzel_bogen.get(b as usize).copied().unwrap_or(0)
            } else {
                self.bogen_suche(node, b)
            };
            if arc == 0 {
                return 0;
            }
            node = self.destination(arc);
        }
        // PERF-1b: Pfadpuffer mit einer Kapazität, die für Wortenden üblicher Einträge reicht (Ergebnis unverändert; spart die
        // Reallokationen je Abfrage).
        let mut path: Vec<u8> = Vec::with_capacity(48);
        let mut count = 0usize;
        self.walk(node, limit, &mut path, &mut count, out);
        count
    }

    /// Rekursiver Abstieg wie in JS: Ausgabe nur solange count < limit; Abbruch wirkt auf allen Ebenen.
    fn walk(
        &self,
        start: usize,
        limit: usize,
        path: &mut Vec<u8>,
        count: &mut usize,
        out: &mut dyn FnMut(&[u8]),
    ) {
        if path.len() > MAX_PATH {
            return;
        }
        // OPT-1: Der Zielknoten eines Bogens mit BIT_TARGET_NEXT ist für alle Bögen derselben Kette gleich (destination() läuft bis
        // zum letzten Bogen der Kette). Er wird einmal je Knoten berechnet; das Ergebnis ist dasselbe wie destination(a).
        let mut target_chain: Option<usize> = None;
        let mut a = start;
        while a != 0 && *count < limit {
            path.push(self.label(a));
            if self.is_final(a) {
                out(path);
                *count += 1;
            }
            let target = if self.byte(a) & BIT_TARGET_NEXT != 0 {
                *target_chain.get_or_insert_with(|| self.kettenziel(start))
            } else {
                self.destination(a)
            };
            if target != 0 {
                self.walk(target, limit, path, count, out);
            }
            path.pop();
            a = self.next_arc(a);
        }
    }

    /// Zielknoten für einen Bogen mit BIT_TARGET_NEXT ab `start` (wie destination() in diesem Fall).
    fn kettenziel(&self, start: usize) -> usize {
        let mut a = start;
        while !self.is_last(a) {
            a = self.next_arc(a);
            if a == 0 {
                return 0;
            }
        }
        self.skip_arc(a)
    }

    /// Wie visit(), sammelt aber alle Folgen (für Tests und kleine Abfragen).
    pub fn completions(&self, prefix: &[u8], limit: usize) -> Vec<Vec<u8>> {
        let mut out: Vec<Vec<u8>> = Vec::new();
        self.visit(prefix, limit, &mut |tail: &[u8]| out.push(tail.to_vec()));
        out
    }
}
