# Draftbound

[English](README.md) · [Mitmachen](CONTRIBUTING.md) · [Aktuelle Version](https://github.com/Chillnight/Draftbound/releases/latest)

Mit Draftbound schreibst du Romane unter Windows. Du kannst an einer einzelnen Szene arbeiten, das ganze Manuskript am Stück lesen oder die Reihenfolge der Szenen auf einer Pinnwand ausprobieren. Deine Bücher liegen auf deinem Rechner. Zum Schreiben brauchst du weder ein Konto noch eine Internetverbindung.

![Die erste Szene von „Die letzte Fähre“ im dunklen Schreibfenster. Links stehen die Kapitel, rechts die Notizen.](docs/images/editor-de.png)

*Die Aufnahme zeigt das Schreibfenster mit geladenem Orthos-Modul.*

## Wenn aus einzelnen Szenen ein Buch wird

Manchmal weißt du schon, wie eine Szene endet. Nur wohin sie gehört, ist noch offen. Gib ihr einen Arbeitstitel, schreib ein paar Stichworte dazu und verschiebe die Karte später auf der Pinnwand. In der Ansicht **Freiform** kannst du Karten umstellen, ohne das Manuskript zu verändern. In **Gruppiert** änderst du die Reihenfolge der Szenen im Buch. Wenn du zwei Fassungen vergleichen möchtest, leg vor dem Umbau einen Schnappschuss an.

Namen, Orte und andere Details kannst du direkt neben der Schreibseite nachschlagen. Schreibst du an einer Reihe, lässt sich dieses Wissen über mehrere Bände hinweg nutzen. Für eine Leseprobe wählst du beim Export die Kapitel aus, die du weitergeben möchtest.

Die Oberfläche gibt es auf Deutsch und Englisch. Die [englische Seite](README.md) zeigt das helle Schreibfenster.

## Ausprobieren

Die neueste Version von Draftbound für Windows x64 findest du auf [GitHub Releases](https://github.com/Chillnight/Draftbound/releases/latest). Lade unter **Assets** die Datei herunter, deren Name auf `-Setup.exe` endet.

Das Setup enthält auch die deutsche Grammatikprüfung. Es ist noch nicht digital signiert. Windows kann beim Start einen unbekannten Herausgeber melden.

Du nutzt Draftbound schon? In den Versionshinweisen steht, ob du von deiner Version direkt wechseln kannst. Speichere dein Projekt, lege eine Sicherung an und schließe Draftbound. Starte das Setup mit demselben Windows-Konto wie bisher und bestätige das Update im vorhandenen Programmordner.

Beim Start fragt Draftbound einmal bei GitHub nach der neuesten Version. Deine Projektdaten bleiben auf deinem Rechner. Wenn du das nicht möchtest, entferne unter **Updates** den Haken bei **Beim Start nach Updates suchen**.

Erscheint ein Hinweis, klicke auf **Update prüfen**. Mit **Installieren** lädt Draftbound das Setup herunter und überprüft es. Anschließend speichert Draftbound deine Arbeit, legt Sicherungen an und schließt sich. Bestätige das Update im Windows-Setup. Ein GitHub-Konto brauchst du dafür nicht.

Fehlt die Schaltfläche **Installieren**, wähle **Manuell herunterladen**. Von älteren Versionen musst du einmal von Hand auf eine Ausgabe wechseln, die signierte Updates unterstützt. Auch bei der portablen Ausgabe und bei Installationen für alle Benutzer lädst du Updates manuell herunter.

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
