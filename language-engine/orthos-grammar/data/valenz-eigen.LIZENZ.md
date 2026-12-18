# Lizenz- und Quellenhinweis: valenz-eigen.json (Aufgabe GL-4)

Stand: 2026-10-15. Erstellt von Claude Haiku 5.5 (Effort max) im Auftrag GL-4; Auftraggeber und Abnahme: Claude Opus 5.5.

## 1. Art der Datei
Die Einträge (Lemmata, Valenzrahmen, Rektionen, Präpositionen, Belegsätze) sind eigene Erstellung. Fremde Listen, Einträge, Formulierungen und Beispielsammlungen wurden nicht übernommen. Die Datei enthält keine Textpassagen aus Romanen oder Nachschlagewerken.

## 2. Quelle je Eintrag (Feld `quelle`)
- `eigene Belegsätze`: eigene Formulierungen, die den Rahmen zeigen (je Eintrag zwei Sätze im Feld `belege`).
- Fundstelle mit Konsultationsnummer (Protokoll `reports/gl-4/konsultationen.txt`):
  - `helfen`: DEUGRA (Q-G02), S. 44 und S. 51 (K-01).
  - `bestehen`: grammis (Q-G01), Frage „bestehen auf“, https://grammis.ids-mannheim.de/fragen/3140 (K-08).
  - `an`, `auf`, `in`, `neben`, `unter`, `über`, `zwischen`: grammis (Q-G01), Seite Wechselpräpositionen, https://grammis.ids-mannheim.de/progr@mm/6858 (K-07).
- Duden (Q-G03) und RW2024 (Q-N01) wurden für diese Datei nicht konsultiert.

## 3. Gesperrte Bestandsdaten
Die W6-Valenz- und Historikdaten (N-9) wurden weder gelesen noch verglichen. Der Lemmatisierungspfad des Kerns (WASM-Kern und Morphologielexikon, nur Lesen) diente der Häufigkeitszählung; das Zählskript liegt unter `tools/w7-gl-4/zaehle-verben.mjs`.

## 4. Häufigkeitsbasis
Die Häufigkeiten stammen aus einer lokalen Zählung der acht dev-Werke (Q-K01/Q-K02). Die Zählliste ist abgeleitete Statistik ohne Textwiedergabe. Diese lokale automatisierte Auswertung entspricht Stufe 4 der Regel 1 des Quellenregisters; Eintrag und Prüfentscheidung durch Opus stehen noch aus.

## 5. Lizenzhinweise
- Morphologiedaten (Q-D01, CC BY-SA 4.0) wurden nur gelesen, nicht kopiert.
- DEUGRA (Q-G02) ist urheberrechtlich geschützt. Aus der Konsultation wurde nichts übernommen; die Angabe verweist nur auf die Fundstelle.
- grammis (Q-G01): Einzelabrufe, keine Kopien.

## 6. Grenzen
Die Einträge sind deskriptive Erkenntnisse (Quellenregister Regel 5), keine normativen Regeln. Sie sind nicht unabhängig fremdgeprüft; die Sicherheitsklasse steht je Eintrag im Feld `sicherheit`. Der Kontrollsatz wurde vor Erstellung der Liste notiert (SHA-256 der Vorab-Datei: e0b6f73cac0e68c2ab42dc244340690e3af762d1edd1ba1f4cc45eeab6a54bf2).

## 7. Lesarten (W7.5 Phase 0, Stand 2026-10-28)

- Feld `lesarten` je Verb: 53 häufige, mehrdeutige Verben mit insgesamt 147 benannten Rahmen (je Verb 2 bis 4). Jeder Rahmen trägt eine `frameId`, eine Lesart, `reflexiv`, Form, Pflicht- und fakultative Ergänzungen, zwei Beispielsätze (`belege`), `quelle` und `status`.
- Quelle: Eigenleistung (Fachurteil Haiku nach G27), keine Übernahme aus einem fremden Werk. Die Beispielsätze sind eigene, synthetische Sätze („eigene Belegsätze“).
- Status: „Fachurteil Haiku (G27), Opus-Prüfung offen“. Die Felder sind nicht normativ und dürfen nicht als sichere Befunde verwendet werden.
- Die Felder `rahmen`, `reflexiv`, `passiv`, `perfekt`, `sicherheit` und `beleg` bleiben unverändert. Der Generator tools/w7-gl-2b/erzeuge-valenz-rust.mjs liest `lesarten` nicht; valenz_daten.rs bleibt byte-gleich.

## 8. Quellenregister-Einträge der W7.5-Lieferung (Stand 2026-10-28, Fachurteil Opus)

| ID | Quelle | Fundort | Stufe | Lizenz | Entscheidung | Bezug |
|---|---|---|---|---|---|---|
| Q-H01 | Fachurteil Haiku (interne KI-Fachurteile nach G27, keine externe Quelle) | `tools\w7-rk-g2a\liste\*.txt` (18 Dateien); Spalte `quelle` = „FH“ in `praepositionalobjekte.tsv` | Eigenleistung | keine Drittlizenz (Opus bestätigt) | Befunde nur aus FH-Zeilen: wahrscheinlicher Fehler (850); Fehlerbefund erst nach Vollprüfung | KASUS-0018, KASUS-0028 (`families/kasus/praepobj_herkunft.rs`) |
| Q-S01 | Dativlisten der Dativlizenz von OG-DE-KONGRUENZ-0013 v3: `DATIVVERBEN_ERGAENZUNG` (35 Lemmata) und `DATIV_PARTIKELVERBEN` (19 Paare) in `families/kongruenz/glb1b.rs` | RK24e (Kernentwicklung, Sonnet) | Eigenleistung | keine Drittlizenz | Fachurteil Opus 2026-10-28: Alle Einträge regieren nach Duden einen Dativ (Pflicht oder fakultativ); die Listen lizenzieren nur die Dativlesart von „den“, sie lösen nie einen Befund aus | KONGRUENZ-0013, `reports\rk24e\ABNAHME.md` |

## 9. Quellenregister-Eintrag RK24-P18 (Stand 2026-10-28)

| ID | Quelle | Fundort | Stufe | Lizenz | Entscheidung | Bezug |
|---|---|---|---|---|---|---|
| Q-S02 | Liste reflexiver Verben (Eigenleistung nach Duden-Verbwörterbuch und Duden-Grammatik, Reflexive Verben; keine Übernahme von Text oder Datenbestand): `REFL_MIT_PP`, `REFL_OHNE_PP`, `NUR_REFLEXIV`, `PARTIZIPIEN` in `core/src/rules/families/kasus/p18_pron.rs` | RK24-P18 (OG-DE-KASUS-0054, -0055) | Eigenleistung, Fachurteil Opus erteilt 2026-10-28 (orientieren gestrichen) | eigene Zusammenstellung | Verben mit reflexiver und nicht reflexiver Lesart (erinnern, ärgern, waschen, unterhalten, treffen, anpassen, integrieren, freuen, interessieren) stehen nicht darin; bei Verben mit nicht reflexiver Lesart gilt nur die Präposition des Reflexivrahmens | KASUS-0054, KASUS-0055 |
