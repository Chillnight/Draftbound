# Entwicklungsstandards für Draftbound

Diese Vorgaben gelten ab jetzt für neue Entwicklungen und wesentliche Änderungen. Bestehender Code wird schrittweise verbessert, wenn der betroffene Bereich bearbeitet wird. Eine vollständige Umbenennung oder Neuentwicklung ist damit nicht beauftragt.

## Sprache und Benennung

- Variablen, Parameter, Funktionen, Klassen, Module und neue interne Schnittstellen erhalten verständliche englische Namen. Die Schreibweise folgt der Sprache und dem Modul: beispielsweise `projectId`, `loadProject`, `ProjectStore` in JavaScript sowie `project_id` und `load_project` in Rust.
- Deutsche Fachbegriffe der Rechtschreibung, Grammatik und linguistischen Analyse dürfen in Orthos deutsch bleiben, wenn sie das Fachkonzept präziser benennen. Das gilt auch für etablierte Regelkennungen und deren fachliche Zuordnung.
- Keine willkürliche Sprachmischung und keine schwer verständlichen Abkürzungen. Fachbegriffe werden innerhalb eines Moduls konsistent verwendet.
- Oberflächentexte und sprachliche Beispiele bleiben in ihrer jeweiligen Sprache. Die Sprache der Benutzeroberfläche ist unabhängig von der Sprache der Bezeichner.
- Gespeicherte Feldnamen, Regel-IDs, IPC-Verträge und externe Schnittstellen werden nicht allein zur sprachlichen Bereinigung geändert. Nötige Änderungen brauchen eine kompatible Übergangsregel oder eine geprüfte Migration.

## Architektur und Wartbarkeit

- Verantwortlichkeiten zwischen Oberfläche, Projektmodell, Speicherung und Sprachprüfung klar trennen. Fachlogik soll möglichst ohne Oberfläche prüfbar sein.
- Zusammenhängende Funktionen in überschaubaren Modulen halten. Große Zentraldateien bei passenden Änderungen gezielt entlasten; neue Funktionen nicht automatisch dort anhängen.
- Objektorientierung, reine Funktionen und Komposition nach ihrer Eignung einsetzen. Klassen sind kein Selbstzweck.
- Zustandsbesitz und Lebenszyklus ausdrücklich festlegen. Neue versteckte globale Zustände und unkontrollierte Seiteneffekte vermeiden.
- Gemeinsame Parser und Datenmodelle wiederverwenden, statt widersprüchliche Parallelimplementierungen aufzubauen.
- Öffentliche Modulgrenzen, IPC-Nachrichten und gespeicherte Daten haben dokumentierte, validierte Verträge. Versionierung und Migration berücksichtigen, wo Daten Prozesse oder Programmversionen überdauern.
- Typen an wichtigen JavaScript-Schnittstellen durch JSDoc und geeignete automatisierte Prüfungen schrittweise absichern. Eine vollständige TypeScript-Migration ist keine Voraussetzung und kein automatischer Auftrag.

## Daten, Sicherheit und Fehlerbehandlung

- Manuskript, Notizen, Weltbau und weitere Projektdaten haben Vorrang vor kosmetischen Vereinfachungen. Schreiben, Wiederherstellung und Migration müssen gegen Abbruch und unvollständige Daten abgesichert sein.
- Eingaben an Vertrauensgrenzen prüfen. Vorhandene Prozessisolierung, Rechtebegrenzungen und Sicherheitsprüfungen erhalten.
- Textanker und Ersetzungen müssen zu Textstand, Projekt und Konfiguration passen. UTF-16-Positionen und bestehende Einfügeverträge nicht durch pauschale Ausnahmen umgehen.
- Fehler nachvollziehbar melden; eingeschränkte Prüfungen oder Teilresultate nicht als vollständigen Erfolg ausgeben.
- Protokolle enthalten keine privaten Manuskriptinhalte oder vertraulichen Daten, sofern dies nicht ausdrücklich für eine begrenzte Diagnose freigegeben wurde.

## Leistung und Ressourcen

- Arbeit bei Eingaben möglichst auf tatsächlich geänderte Inhalte begrenzen. Teure Aufgaben außerhalb des Oberflächenprozesses ausführen.
- Zwischenspeicher, Warteschlangen, Ergebnismengen und Hintergrundaufgaben benötigen angemessene Grenzen, Invalidierung und gegebenenfalls Abbruchmöglichkeiten.
- Langsame oder veraltete Antworten dürfen keinen neueren Zustand überschreiben.
- Optimierungen anhand reproduzierbarer Messungen bewerten und gegen korrektes Verhalten prüfen. Keine satzbezogenen Sonderfälle anstelle allgemeiner grammatischer Regeln einbauen.

## Werkzeuge und Prüfung

- Unterstützte, gepflegte Werkzeuge verwenden und Abhängigkeiten bewusst aktualisieren. Keine ungeprüften Versionssprünge allein wegen einer höheren Versionsnummer.
- Formatierung, Linting und Typprüfung bei ihrer Einführung auf einen klaren Bereich anwenden; keine massenhaften Formatänderungen mit fachlichen Änderungen vermischen. Diese Datei führt solche Werkzeuge noch nicht ein.
- Für Fehlerkorrekturen aussagekräftige Regressionstests mit positiven und negativen Gegenfällen verwenden. Wenn möglich, öffentliche Modulverträge testen statt Quelltextfragmente auszuschneiden und mit fehlenden Importen auszuführen.
- Während der Entwicklung gezielte Tests und Integritätsprüfungen ausführen. Breite Regressionen bei entsprechendem Risiko oder an vereinbarten Integrations- und Abnahmepunkten durchführen.
- Node-, Rust-, Browser-, native App- und Paketprüfungen getrennt ausweisen. Ein grüner Modultest ersetzt keine erforderliche Prüfung in der echten App.

## Änderungen und Auslieferung

- Änderungen aufgabenbezogen und nachvollziehbar halten; notwendige Dokumentation und Tests gemeinsam aktualisieren.
- Bekannte Risiken, ausgelassene Prüfungen und verbleibende Fehler konkret benennen. Zukunftsfähigkeit bedeutet wartbare, erweiterbare Strukturen, keine Garantie gegen jede spätere Änderung.
- Installer und portable Pakete enthalten benötigten Programmcode, Laufzeitressourcen und erforderliche Lizenzhinweise. Arbeitsaufträge, diese Entwicklungsstandards, QA-Berichte, private Texte und Zwischenkopien werden nicht mitgeliefert.
