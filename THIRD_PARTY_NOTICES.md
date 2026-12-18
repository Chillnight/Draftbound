# Draftbound — Language resource notices

This notice covers the local language engine resources. Existing application, font, PDF and editor dependency notices remain in THIRD-PARTY.md and the original package license files. The machine-readable language-resource-manifest.json records exact versions, hashes, embedded metadata, source evidence and packaging paths. It is the inventory authority; it replaces the earlier inventory that included the Java libraries of the removed LanguageTool distribution.

All third-party code and data retain their own terms. Draftbound does not relicense them. Language license texts and original npm notices are included in app.asar and staged under resources/language/licenses. The offline catalog also includes the runtime notices and source instructions under resources/notices. See LICENSES/SOURCES.md for the versioned source package and upstream build references. Source archives and PDFs are excluded from the application and installer.

## LanguageTool-derived data

LanguageTool is no longer part of the application: no LanguageTool code, no Java runtime and no bridge are shipped. Some Orthos data and rule labels derive from LanguageTool resources (LGPL-2.1-or-later, commit d342d2beca4b288e3034d0d2f35fdf58be583fa1, https://github.com/languagetool-org/languagetool/tree/d342d2beca4b288e3034d0d2f35fdf58be583fa1). The complete LGPL-2.1 text is LICENSES/text/LGPL-2.1.txt.

- Orthos spelling data (W7 SP-LX update): selected valid word forms and explicit forbidden forms from the LanguageTool German resources. The per-entry resource and line provenance is kept in tools/speller/data/lt-lexik-sp-lx.json of the separate Orthos source bundle and summarized in lexicon/runtime/orthos-de/NOTICE.txt. This entry closes the open point named there ("license notice open in THIRD_PARTY_NOTICES"): origin LanguageTool German resources, license LGPL-2.1-or-later, no upstream terms replaced.
- German morphology: the extracted german-pos-dict 1.2.4 dictionaries (CC-BY-SA-4.0, see below) come from the german-pos-dict component of the same distribution; the jar itself is not shipped.
- Rule origin: grammar rules that Orthos re-implemented carry an origin label ("LT ...", LGPL-2.1, decision G30) in the rule table, and language-engine/orthos-grammar/migration/lt-rule-map.json maps earlier LanguageTool rule IDs to Orthos rules. Stored LT.* exceptions of old projects stay inert and visible.

## Hunspell

Hunspell spelling uses hunspell-asm 4.0.2 (MIT wrapper), its pinned transitive loader packages, and the original Hunspell 1.6.2 WebAssembly build under LGPL-2.1 / GPL-2.0 / MPL-1.1 alternatives. The unchanged Hunspell engine source is available under MPL 1.1 in the matching release companion at source-jars/hunspell-v1.6.2-source.zip. The wrapper sources are alongside it. See build-recipes/Hunspell.md for the original build inputs and their hashes. See LICENSES/RUNTIME.md for the emscripten-wasm-loader notice. The 28 original fantasy vocabulary entries are dedicated under CC0-1.0. The dedication applies to that vocabulary text only.

## Dictionaries and language data

The reviewed German morphology set 2026.10.5 contains the eight-entry seed and the separately reviewed runtime delta, adapted from German Wiktionary under CC-BY-SA-4.0. Pinned entry revisions, contributor history links and changes are retained in LICENSES/text/Draftbound-Lexicon-Notice.txt; the reviewed delta has its source-scoped notice at lexicon/runtime/delta-sources.txt. Individual Duden entries were checked as targeted references; potentially dependent Wiktionary references do not automatically count as independent A-confidence evidence. No commercial dictionary database, definitions or examples were imported. AI candidates and the raw imported frami master are excluded from runtime packages. The existing fantasy vocabulary remains separate under its original terms.

DE-AT, DE-DE and DE-CH Hunspell dictionary pairs are unchanged LibreOffice/frami files pinned to dictionaries commit 32b006a2c22a4ac7e8ed3f03346f7b3d85a970a4. Preserve the dictionary README, GPL-2.0/GPL-3.0 alternatives and attributions to Bjoern Jacke and Franz Michael Baumann. The older LGPL dictionary notice is also retained as upstream material; the selected frami data terms are recorded separately.

dictionary-en 4.0.0 contains MIT/BSD wrapper and SCOWL-derived data with multiple underlying attribution notices. dictionary-en-notices.txt and the original package license reproduce those notices; do not treat the entire wordlist as a single MIT work. German POS data 1.2.4 uses CC-BY-SA-4.0 with the original Morphy and related source notices. The matching german-pos-dict source archive is supplied separately in the release companion.

## W6 data components

The Orthos 2026.11.3 artifact is a composite of separately attributed sources. The manifest selects GPL-3.0-only for the derived frami word-form work. The original dictionaries retain their GPL alternatives. The official wordlist by the Rat für deutsche Rechtschreibung is used under CC BY 4.0. German POS, wordfreq by Robyn Speer et al., German Wiktionary and Wikipedia contributions retain CC BY-SA 4.0 attribution. See lexicon/runtime/orthos-de/NOTICE.txt for selections, flags, ranking, changes and revisions. See LICENSES/text/Wiktionary-credits.txt for revisions and changes to historical forms, dialect markers and verb data. Editorial material and spelling policy references are identified separately.

The 2026.10.6 standalone input adds Haustein based on one Duden online lookup dated 2026-10-12. Only standalone noun and inflection facts are retained; no Duden article text or examples are included, and provider-page reuse licensing was not assessed. Ortstein is based on German Wiktionary revision 9508271 under CC BY-SA 4.0; only standalone noun and inflection facts are retained. These source-specific facts are separately listed in the language manifest. Duden references in the generated runtime NOTICE remain scoped to authored genre records.

OpenThesaurus German synonym data, copyright 2003-2025 Daniel Naber / OpenThesaurus.de, is used under the selected LGPL-2.1 option. The data is a separate replaceable resource at lexicon/runtime/thesaurus/openthesaurus-de.json; its attribution and complete license text are retained at lexicon/runtime/thesaurus/LICENSE-openthesaurus.txt. Source and modified-data hashes are recorded in lexicon/runtime/thesaurus/manifest.json. The original export ZIP and filter/build recipe are in the separate release companion. German hyphenation patterns are MIT-licensed; the generated pattern module preserves the upstream copyright and complete MIT permission notice.

The German orthography reference is the 2024 Rat für deutsche Rechtschreibung rulebook. It is linked for explanation, not copied into this application. Draftbound rules are contextual suggestions and are not certified official rule implementations.

The W7 SP-LX update adds selected valid forms and explicit forbidden forms from the LanguageTool German resources at commit d342d2beca4b288e3034d0d2f35fdf58be583fa1. The per-entry resource/line provenance is retained in tools/speller/data/lt-lexik-sp-lx.json in the separate Orthos source bundle and summarized in the runtime NOTICE. Preserve the LanguageTool LGPL-2.1 resource notice, the igerman98/frami GPL alternatives and the Schreiber public-domain attribution identified there; no upstream terms are replaced. The matching build snapshot, grapheme input and complete LGPL-2.1 text are included in that separate bundle.

## Hunspell loader dependencies

| Package | Version | Terms |
| --- | --- | --- |
| dictionary-en | 4.0.0 | MIT AND BSD-3-Clause; source data notices recorded separately |
| hunspell-asm | 4.0.2 | MIT wrapper AND (LGPL-2.1 OR GPL-2.0 OR MPL-1.1 embedded Hunspell engine) |
| emscripten-wasm-loader | 3.0.3 | MIT |
| getroot | 1.0.0 | MIT |
| nanoid | 2.1.11 | MIT |
| normalize-path | 2.1.1 | MIT |
| remove-trailing-separator | 1.1.0 | ISC |
| tslib | 1.14.1 | 0BSD |
| unixify | 1.0.0 | MIT |

Available original copyright and permission notices are copied in LICENSES/npm-original-notices. This includes the ISC remove-trailing-separator notice and the Microsoft tslib 0BSD notice. The generic MIT and BSD templates do not establish attribution for packages without a notice.

## Corresponding source archives

- OpenThesaurus-Textversion.zip — OpenThesaurus original text export and license; SHA-256 e7004d4d57a0de9226ccf5176aa589a49a85282b38866a5b5697fd3e9272d253
- orthos-de-2026.11.3-source.zip — Orthos 2026.11.3 corresponding source bundle; SHA-256 5cd92f0ae89ac3040b4b0151f39b0c097e78678a7368d32060156214e6692f5b
- german-pos-dict-1.2.4-source-a0d7adc94c13c0532e087b839159452663f7ea93.zip — german-pos-dict 1.2.4; SHA-256 9ddd243f4b5ea6b5e9b61164cfb9325ab56de8da610c998f639802cd9566c6d5
- hunspell-asm-v4.0.2-source.zip — hunspell-asm 4.0.2; SHA-256 2f130a201bc62ee5874bea2cdfd44feeee0cd10333747586d92f7b4c4723111b
- hunspell-v1.6.2-source.zip — Hunspell 1.6.2; SHA-256 13a3620bafdd59a1b0aea2a746f1f63c75050127aa2386b7d4e6e423ae1deecd

The separate companion inventory covers these archives, the Hunspell build guide and two thesaurus build recipes. SOURCE-CONTENTS.json lists each file size and SHA-256. Source records in the language manifest mark every companion file as excluded from the installer. See LICENSES/SOURCES.md for additional inputs needed to reproduce the data.

This is a scoped technical resource audit, not a whole-application SPDX inventory or a legal opinion. The original license terms remain authoritative.

## W6 component attribution details

### German hyphenation patterns

```
German hyphenation patterns (reformed orthography, 2006), hyph-de-1996.tex, version 2024-02-28
Used as data in language-engine/hyphen-de-1996.mjs (generated by tools/hyphen/build-patterns.mjs).
Source: https://repo.or.cz/w/wortliste.git?a=commit;h=304aaa2188a75e57afe36bad0443d90a9c715b8e
SHA-256 of the TeX file: 374ad1ce3263f8a2791ec070ef9b516c532dae64456f3fb656e617e8ae53a9d3
Authors: Deutschsprachige Trennmustermannschaft (trennmuster@dante.de)

copyright: Copyright (c) 2013-2024
           Stephan Hennig, Werner Lemberg, Günter Milde,
           Sander van Geloven, Georg Pfeiffer, Gisbert W. Selke,
           Tobias Wendorf, Keno Wehr

licence:
    name: MIT
    url:  https://opensource.org/licenses/mit-license.php
    text: >
          Permission is hereby granted, free of charge, to any person
          obtaining a copy of this software and associated documentation
          files (the “Software”), to deal in the Software without
          restriction, including without limitation the rights to use,
          copy, modify, merge, publish, distribute, sublicense, and/or
          sell copies of the Software, and to permit persons to whom the
          Software is furnished to do so, subject to the following
          conditions:

          The above copyright notice and this permission notice shall be
          included in all copies or substantial portions of the Software.

          THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND,
          EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
          OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
          NONINFRINGEMENT.  IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
          HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
          WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
          FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
          OTHER DEALINGS IN THE SOFTWARE.
```

### OpenThesaurus German synonym data

```
THIRD-PARTY NOTICE: OpenThesaurus (German synonym data)
=========================================================

Component:    OpenThesaurus.de text export, used for synonym suggestions in Draftbound
              (lexicon/runtime/thesaurus/openthesaurus-de.json)
Attribution:  OpenThesaurus.de (copyright 2003-2025 Daniel Naber, as stated in the export header)
Source:       https://openthesaurus.de/export/OpenThesaurus-Textversion.zip
              Download page: https://openthesaurus.de/about/download
Export:       "Automatically generated 2026-10-10 23:01" (from the export header)
Downloaded:   2026-10-11
Archive:      OpenThesaurus-Textversion.zip, 1,607,147 bytes
              SHA-256 e7004d4d57a0de9226ccf5176aa589a49a85282b38866a5b5697fd3e9272d253
Delivery:     The original export ZIP and the pinned filter/build recipe are in the separate release companion;
              the application contains only the filtered data, its manifest and the selected license text.
Extracted:    openthesaurus.txt, 4,066,635 bytes; LICENSE.txt, 45,806 bytes (copied to
              lexicon/runtime/thesaurus/LICENSE-openthesaurus.txt)
Source sha:   the builder records the SHA-256 of openthesaurus.txt in
              lexicon/runtime/thesaurus/manifest.json (source.sha256)

Licence
-------
The export is offered under a choice of two licences; the licensee chooses which applies:
  - GNU Lesser General Public License, version 2.1 (LGPL-2.1), full text in LICENSE-openthesaurus.txt
  - Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)
The download page says of the data: "Sie stehen unter der Creative Commons Attribution-ShareAlike 4.0"
(quoted from the page; the page also links the LGPL 2.1 text). The export's own LICENSE.txt says that
users can choose LGPL or CC-BY-SA 4.0.

Draftbound elects LGPL-2.1 for this data (the choice in the project brief for agent OT).
Consequences of that election:
  1. The data is a separate file, not compiled into the engine code. The data module can be
     replaced by any file with the same schema (schemaVersion 1, see validateThesaurusData in
     language-engine/thesaurus.mjs) without rebuilding the engine.
  2. Replacing it: put another file at lexicon/runtime/thesaurus/openthesaurus-de.json (or pass
     any object with the same schema to createThesaurus({ data })). Nothing else changes.
  3. Keep LICENSE-openthesaurus.txt and this notice with any distribution that contains the data file.
  4. If the CC BY-SA 4.0 licence is chosen instead, attribution and share-alike obligations apply to
     the data file; the code in language-engine/thesaurus.mjs does not contain OpenThesaurus data.

Related third-party component:
  The lemmatiser and the paradigms use the German morphology dictionaries in
  lexicon/runtime/morphology-de/ (LanguageTool german-pos-dict 1.2.4, CC BY-SA 4.0, attribution
  "German POS dictionary by Daniel Naber and contributors (Morphy-derived data)"; see its NOTICE.txt).
  The synonym suggestions are only as good as those lemmas and paradigms.

Changes made by Draftbound: the export was filtered and restructured (synsets, normalised terms, register
marks, word classes, a rank-based size cut; see manifest.json and tools/thesaurus/build-thesaurus.mjs).
```
