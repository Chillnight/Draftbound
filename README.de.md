# Draftbound

[English](README.md) · [Mitmachen](CONTRIBUTING.md) · [Downloads](https://github.com/Chillnight/Draftbound/releases)

Mit Draftbound schreibst du Romane unter Windows. Du kannst an einer einzelnen Szene arbeiten, das ganze Manuskript am Stück lesen oder die Reihenfolge der Szenen auf einer Pinnwand ausprobieren. Deine Bücher liegen auf deinem Rechner. Zum Schreiben brauchst du weder ein Konto noch eine Internetverbindung.

![Die erste Szene von „Die letzte Fähre“ im dunklen Schreibfenster. Links stehen die Kapitel, rechts die Notizen.](docs/images/editor-de.png)

*Die Aufnahme zeigt das Schreibfenster mit geladenem Orthos-Modul.*

## Wenn aus einzelnen Szenen ein Buch wird

Manchmal weißt du schon, wie eine Szene endet. Nur wohin sie gehört, ist noch offen. Gib ihr einen Arbeitstitel, schreib ein paar Stichworte dazu und verschiebe die Karte später auf der Pinnwand. In der Ansicht **Freiform** kannst du Karten umstellen, ohne das Manuskript zu verändern. In **Gruppiert** änderst du die Reihenfolge der Szenen im Buch. Wenn du zwei Fassungen vergleichen möchtest, leg vor dem Umbau einen Schnappschuss an.

Namen, Orte und andere Details kannst du direkt neben der Schreibseite nachschlagen. Schreibst du an einer Reihe, lässt sich dieses Wissen über mehrere Bände hinweg nutzen. Für eine Leseprobe wählst du beim Export die Kapitel aus, die du weitergeben möchtest.

Die Oberfläche gibt es auf Deutsch und Englisch. Die [englische Seite](README.md) zeigt das helle Schreibfenster.

## Ausprobieren

Auf der [Downloadseite für 0.3.31.1](https://github.com/Chillnight/Draftbound/releases/tag/v0.3.31.1) findest du **Draftbound-0.3.31.1-Setup.exe** für Windows x64. Das Setup enthält auch die deutsche Grammatikprüfung. Es ist noch nicht digital signiert. Windows kann beim Start einen unbekannten Herausgeber melden.

Wenn du bereits mit Draftbound schreibst, speichere dein Projekt und lege eine Sicherung an. Schließe Draftbound und starte das Setup mit demselben Windows-Konto wie bisher. Bestätige das Update im vorhandenen Programmordner. Du kannst direkt von 0.3.29, 0.3.30 bis 0.3.30.4 oder 0.3.31 wechseln.

Beim Start fragt Draftbound einmal bei GitHub nach der neuesten Version. Deine Projektdaten bleiben auf deinem Rechner. Wenn du das nicht möchtest, entferne unter **Updates** den Haken bei **Beim Start nach Updates suchen**. Mit **Update prüfen** kannst du jederzeit selbst nachsehen. Über **Manuell herunterladen** kommst du ohne Konto zur [Downloadseite](https://github.com/Chillnight/Draftbound/releases).

## Aus dem Quellcode starten

Zum Starten aus dem Quellcode brauchst du Windows x64, Node.js 24 und npm. Öffne PowerShell im Projektordner und führe diese Befehle aus.

```powershell
npm ci
$env:DRAFTBOUND_CONFIG_DIR = Join-Path $env:LOCALAPPDATA 'DraftboundDev\Profile'
$env:DRAFTBOUND_DEFAULT_ROOT = Join-Path $env:USERPROFILE 'DraftboundDev\Books'
npm start
```

Damit bekommt die Entwicklungsversion eigene Einstellungen und einen eigenen Bücherordner. Leg am besten zuerst ein Testprojekt an. Wenn du ein vorhandenes Buch ausprobieren möchtest, kopiere den **gesamten Projektordner**. Ein Manuskript kann aus mehreren Dateien bestehen.

**Deutsche Grammatikprüfung** braucht das passende WebAssembly-Modul von Orthos. Der Rust-Quellcode liegt bei. Solange das Modul fehlt, weist Draftbound auf die eingeschränkte Prüfung hin. Schreiben und Rechtschreibvorschläge funktionieren weiterhin. Näheres dazu steht in den [Entwicklungshinweisen](CONTRIBUTING.md#orthos).

## Rückmeldungen

Wenn etwas hakt, kannst du [auf Deutsch oder Englisch einen Fehler melden](https://github.com/Chillnight/Draftbound/issues). Ein kurzer erfundener Beispielsatz hilft meistens mehr als ein ganzes Kapitel. Bitte lass Manuskripte, Sicherungen und persönliche Dateipfade aus öffentlichen Meldungen heraus.

## Lizenz

Für den eigenen Code und die Dokumentation von Draftbound gilt die [MIT-Lizenz](LICENSE). Wörterbücher, Schriften, Sprachdaten und eingebundene Software haben eigene Bedingungen. Die Hinweise findest du unter [Drittanbieter](THIRD-PARTY.md), [Sprachressourcen](THIRD_PARTY_NOTICES.md) und [Quellarchive](LICENSES/SOURCES.md).
