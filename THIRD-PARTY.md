# Eingebundene Bestandteile

Unter **Hilfe → Lizenzen und Quellen** stehen die Hinweise auch offline zur Verfügung. Die installierte Anwendung und die portable Ausgabe verwenden lokale Texte unter `resources/notices` sowie die mitgelieferten Electron- und Chromium-Dateien. Die getrennte Lieferung enthält zusätzlich den Ordner `legal`. [Quellpaket und Nachbau](LICENSES/SOURCES.md) erklärt die Zuordnung zur Ausgabe und die Herkunft der Bauanleitungen.

## Wörterbücher und Prüfer

- **Deutsch (AT, DE, CH): LibreOffice/frami**, Basis igerman98 von Bjoern Jacke, Erweiterung von Franz Michael Baumann. Originaldateien und Lizenztexte liegen in `dictionaries/`. Lizenz: GPL Version 2 oder 3. Quelle: https://github.com/LibreOffice/dictionaries/tree/master/de . Herkunft, Downloadzeit und SHA-256 jeder Originaldatei stehen in `dictionaries/sources.json`. Die Dateien werden unverändert aufbewahrt; `spell.mjs` wandelt die Originalkodierung ausschließlich beim Laden im Arbeitsspeicher in UTF-8 um. Die Bezugsadressen stehen in `dictionaries/sources.json`.
- **Englisch (USA): dictionary-en / SCOWL**, MIT- und BSD-Lizenzteile. Originalwörterbuch und ausführliche Lizenzhinweise in `node_modules/dictionary-en/license`. Quelle: https://github.com/wooorm/dictionaries/tree/main/dictionaries/en .
- **hunspell-asm 4.0.2**, MIT-lizenzierter Wrapper um Hunspell, lokales WebAssembly. Wrapper-Lizenz in `node_modules/hunspell-asm/LICENSE`; Hunspell unter seinen ursprünglichen LGPL/GPL/MPL-Lizenzoptionen. Quelle: https://github.com/kwonoj/hunspell-asm . Hunspell-Quellcode und Lizenz: https://github.com/hunspell/hunspell .

## Schriftarten

**Source Serif 4**, **Literata**, **Lora** und **Noto Sans** werden über Fontsource bezogen und als unveränderte lokale WOFF2-Dateien ausgeliefert. Lizenz: SIL Open Font License 1.1. Die jeweiligen Original-Lizenztexte liegen neben den Schriften in `public/fonts/*-LICENSE.txt`. Die verwendete Schrift wird mit ihrer Lizenz im EPUB mitgeführt. Fontsource-Paketversionen stehen in `package-lock.json`; `scripts/prepare-fonts.mjs` kopiert die lateinischen Varianten Normal, Kursiv, Fett und Fett-Kursiv.

Quellen: https://fontsource.org/fonts/source-serif-4 , https://fontsource.org/fonts/literata , https://fontsource.org/fonts/lora , https://fontsource.org/fonts/noto-sans .

Georgia, Times New Roman, Cambria, Calibri, Arial, Verdana und Trebuchet MS verwendet Draftbound aus den auf dem Betriebssystem vorhandenen Schriften. Diese Schriftdateien werden nicht kopiert oder mitgeliefert. Word verwendet Schriften, die auf dem Zielsystem installiert sind; Draftbound bettet keine Schriftdateien in DOCX ein.

## Windows-App und PDF-Import

- **Electron 44.5.1**: MIT; Chromium/Node.js mit ihren mitgelieferten Lizenzhinweisen. Die distributierten Dateien enthalten `LICENSE.electron.txt` und `LICENSES.chromium.html`. Quelle: https://www.electronjs.org/ .
- **Mozilla PDF.js / pdfjs-dist 6.4.299** (Build d0991a0d5) verwendet die Apache License 2.0. Die Originaltexte für PDF.js, Schriften, CMaps, Farbprofile und Bilddecoder liegen in `LICENSES/runtime/pdfjs-dist`. Quelle: https://github.com/mozilla/pdf.js .
- **QuickJS, emscripten-wasm-loader 3.0.3 und @napi-rs/canvas 1.0.10** sind in den [Hinweisen zu den Laufzeitkomponenten](LICENSES/RUNTIME.md) aufgeschlüsselt. Dort stehen auch die Hinweise zu Skia und den zugehörigen Bibliotheken.

## Language-Engine ab 0.3.0

THIRD_PARTY_NOTICES.md und language-resource-manifest.json dokumentieren Hunspell-WASM, die Orthos-Daten, Wörterbücher und Sprachressourcen. Die aus LanguageTool-Ressourcen abgeleiteten Daten und Regelherkünfte sind dort ausgewiesen. Die Wortprüfung verwendet Hunspell-WASM und den Orthos-Speller. Der unveränderte Hunspell-Kern ist unter MPL 1.1 im zugehörigen Quellpaket unter `source-jars/hunspell-v1.6.2-source.zip` erhältlich. Die weiteren Lizenzoptionen bleiben erhalten. Die Wiktionary-Quellen zu historischen Schreibweisen, Dialekten und Verben stehen in `LICENSES/text/Wiktionary-credits.txt`.


## Referenzausgaben im Werkvergleich

Die lokalen Vergleichswerte für Theodor Fontanes *Grete Minde* (DEU046), Johanna Spyris *Heidis Lehr- und Wanderjahre* und Gustav Meyrinks *Der Golem* wurden für Draftbound aus dem deutschen European Literary Text Collection-Korpus (ELTeC-deu v1.0.0) berechnet. Die konkreten Ausgaben, Quell-IDs, Urheber der TEI-Auszeichnung und Messhinweise stehen im Werkvergleich. Die Anwendung enthält aggregierte Messwerte. Die literarischen Quelltexte sind laut Korpusbeschreibung gemeinfrei. Die TEI-Auszeichnung steht unter CC BY 4.0. Herausgeber der verwendeten Korpusversion sind Leonard Konle, Fotis Jannidis, Carolin Odebrecht und Lou Burnard.

[Korpusversion und Mitwirkende](https://doi.org/10.5281/zenodo.4662482) · [Korpusbeschreibung](https://github.com/COST-ELTeC/ELTeC-deu/tree/v1.0.0) · [Creative Commons Namensnennung 4.0](https://creativecommons.org/licenses/by/4.0/)
