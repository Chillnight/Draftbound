// Writes THIRD_PARTY_NOTICES.md and the original npm notices from language-resource-manifest.json (M5 inventory:
// no Java, LanguageTool or bridge entries; the LanguageTool-derived data notice stays). The rendering is pure so it
// can be compared with the checked-in notice file.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const SUPPLEMENTAL_MARKER='\n## W6 component attribution details';
const NOTICE_FILE_PATTERN=/(?:^|\/)(?:license|copying|notice)(?:[._-].*)?$/iu;
/** Hand-maintained tail of THIRD_PARTY_NOTICES.md that is kept as it is. */
export function supplementalSection(existingNotices){const start=existingNotices.indexOf(SUPPLEMENTAL_MARKER);return start<0?'':existingNotices.slice(start);}
export function noticePackages(manifest){return [manifest.npmRuntimePackages.dictionaryEn,manifest.npmRuntimePackages.hunspellAsm,...manifest.npmRuntimePackages.wasmLoaderDependencies];}
/** Original license, copying and notice files of the shipped npm packages: {source, directory, name}. */
export function npmNoticeFiles(manifest){
  return noticePackages(manifest).flatMap(pkg=>pkg.files.filter(file=>NOTICE_FILE_PATTERN.test(file.path)).map(file=>({source:file.path,directory:path.join('LICENSES','npm-original-notices',pkg.name.replaceAll('/','_')),name:path.basename(file.path)})));
}
export function renderLanguageNotices(manifest,supplementalNotices=''){
const packages=noticePackages(manifest);
const lines=[
 '# Draftbound — Language resource notices','',
 'This notice covers the local language engine resources. Existing application, font, PDF and editor dependency notices remain in THIRD-PARTY.md and the original package license files. The machine-readable language-resource-manifest.json records exact versions, hashes, embedded metadata, source evidence and packaging paths. It is the inventory authority; it replaces the earlier inventory that included the Java libraries of the removed LanguageTool distribution.','',
 'All third-party code and data retain their own terms. Draftbound does not relicense them. Language license texts and original npm notices are included in app.asar and staged under resources/language/licenses. The offline catalog also includes the runtime notices and source instructions under resources/notices. See LICENSES/SOURCES.md for the versioned source package and upstream build references. Source archives and PDFs are excluded from the application and installer.','',
 '## LanguageTool-derived data','',
 `LanguageTool is no longer part of the application: no LanguageTool code, no Java runtime and no bridge are shipped. Some Orthos data and rule labels derive from LanguageTool resources (LGPL-2.1-or-later, commit ${manifest.upstreamPins.languageToolDerivedData.commit}, ${manifest.upstreamPins.languageToolDerivedData.sourceUrl}). The complete LGPL-2.1 text is LICENSES/text/LGPL-2.1.txt.`,'',
 '- Orthos spelling data (W7 SP-LX update): selected valid word forms and explicit forbidden forms from the LanguageTool German resources. The per-entry resource and line provenance is kept in tools/speller/data/lt-lexik-sp-lx.json of the separate Orthos source bundle and summarized in lexicon/runtime/orthos-de/NOTICE.txt. This entry closes the open point named there ("license notice open in THIRD_PARTY_NOTICES"): origin LanguageTool German resources, license LGPL-2.1-or-later, no upstream terms replaced.',
 '- German morphology: the extracted german-pos-dict 1.2.4 dictionaries (CC-BY-SA-4.0, see below) come from the german-pos-dict component of the same distribution; the jar itself is not shipped.',
 '- Rule origin: grammar rules that Orthos re-implemented carry an origin label ("LT ...", LGPL-2.1, decision G30) in the rule table, and language-engine/orthos-grammar/migration/lt-rule-map.json maps earlier LanguageTool rule IDs to Orthos rules. Stored LT.* exceptions of old projects stay inert and visible.','',
 '## Hunspell','',
 'Hunspell spelling uses hunspell-asm 4.0.2 (MIT wrapper), its pinned transitive loader packages, and the original Hunspell 1.6.2 WebAssembly build under LGPL-2.1 / GPL-2.0 / MPL-1.1 alternatives. The unchanged Hunspell engine source is available under MPL 1.1 in the matching release companion at source-jars/hunspell-v1.6.2-source.zip. The wrapper sources are alongside it. See build-recipes/Hunspell.md for the original build inputs and their hashes. See LICENSES/RUNTIME.md for the emscripten-wasm-loader notice. The 28 original fantasy vocabulary entries are dedicated under CC0-1.0. The dedication applies to that vocabulary text only.','',
 '## Dictionaries and language data','',
 'The reviewed German morphology set 2026.10.5 contains the eight-entry seed and the separately reviewed runtime delta, adapted from German Wiktionary under CC-BY-SA-4.0. Pinned entry revisions, contributor history links and changes are retained in LICENSES/text/Draftbound-Lexicon-Notice.txt; the reviewed delta has its source-scoped notice at lexicon/runtime/delta-sources.txt. Individual Duden entries were checked as targeted references; potentially dependent Wiktionary references do not automatically count as independent A-confidence evidence. No commercial dictionary database, definitions or examples were imported. AI candidates and the raw imported frami master are excluded from runtime packages. The existing fantasy vocabulary remains separate under its original terms.','',
 'DE-AT, DE-DE and DE-CH Hunspell dictionary pairs are unchanged LibreOffice/frami files pinned to dictionaries commit 32b006a2c22a4ac7e8ed3f03346f7b3d85a970a4. Preserve the dictionary README, GPL-2.0/GPL-3.0 alternatives and attributions to Bjoern Jacke and Franz Michael Baumann. The older LGPL dictionary notice is also retained as upstream material; the selected frami data terms are recorded separately.','',
 'dictionary-en 4.0.0 contains MIT/BSD wrapper and SCOWL-derived data with multiple underlying attribution notices. dictionary-en-notices.txt and the original package license reproduce those notices; do not treat the entire wordlist as a single MIT work. German POS data 1.2.4 uses CC-BY-SA-4.0 with the original Morphy and related source notices. The matching german-pos-dict source archive is supplied separately in the release companion.','',
 '## W6 data components','',
 'The Orthos 2026.11.3 artifact is a composite of separately attributed sources. The manifest selects GPL-3.0-only for the derived frami word-form work. The original dictionaries retain their GPL alternatives. The official wordlist by the Rat für deutsche Rechtschreibung is used under CC BY 4.0. German POS, wordfreq by Robyn Speer et al., German Wiktionary and Wikipedia contributions retain CC BY-SA 4.0 attribution. See lexicon/runtime/orthos-de/NOTICE.txt for selections, flags, ranking, changes and revisions. See LICENSES/text/Wiktionary-credits.txt for revisions and changes to historical forms, dialect markers and verb data. Editorial material and spelling policy references are identified separately.','',
 'The 2026.10.6 standalone input adds Haustein based on one Duden online lookup dated 2026-10-12. Only standalone noun and inflection facts are retained; no Duden article text or examples are included, and provider-page reuse licensing was not assessed. Ortstein is based on German Wiktionary revision 9508271 under CC BY-SA 4.0; only standalone noun and inflection facts are retained. These source-specific facts are separately listed in the language manifest. Duden references in the generated runtime NOTICE remain scoped to authored genre records.','',
 'OpenThesaurus German synonym data, copyright 2003-2025 Daniel Naber / OpenThesaurus.de, is used under the selected LGPL-2.1 option. The data is a separate replaceable resource at lexicon/runtime/thesaurus/openthesaurus-de.json; its attribution and complete license text are retained at lexicon/runtime/thesaurus/LICENSE-openthesaurus.txt. Source and modified-data hashes are recorded in lexicon/runtime/thesaurus/manifest.json. The original export ZIP and filter/build recipe are in the separate release companion. German hyphenation patterns are MIT-licensed; the generated pattern module preserves the upstream copyright and complete MIT permission notice.','',
 'The German orthography reference is the 2024 Rat für deutsche Rechtschreibung rulebook. It is linked for explanation, not copied into this application. Draftbound rules are contextual suggestions and are not certified official rule implementations.','',
 'The W7 SP-LX update adds selected valid forms and explicit forbidden forms from the LanguageTool German resources at commit d342d2beca4b288e3034d0d2f35fdf58be583fa1. The per-entry resource/line provenance is retained in tools/speller/data/lt-lexik-sp-lx.json in the separate Orthos source bundle and summarized in the runtime NOTICE. Preserve the LanguageTool LGPL-2.1 resource notice, the igerman98/frami GPL alternatives and the Schreiber public-domain attribution identified there; no upstream terms are replaced. The matching build snapshot, grapheme input and complete LGPL-2.1 text are included in that separate bundle.','',
 '## Hunspell loader dependencies','',
 '| Package | Version | Terms |','| --- | --- | --- |',
 ...packages.map(pkg=>`| ${pkg.name} | ${pkg.version} | ${pkg.licenseExpression.replaceAll('|','\\|')} |`),'',
 'Available original copyright and permission notices are copied in LICENSES/npm-original-notices. This includes the ISC remove-trailing-separator notice and the Microsoft tslib 0BSD notice. The generic MIT and BSD templates do not establish attribution for packages without a notice.','',
 '## Corresponding source archives','',
 ...manifest.sourceArtifacts.separateSourceCompanion.files.filter(source=>source.kind==='source-archive').map(source=>`- ${path.basename(source.path)} — ${source.name}; SHA-256 ${source.sha256}`),'',
 'The separate companion inventory covers these archives, the Hunspell build guide and two thesaurus build recipes. SOURCE-CONTENTS.json lists each file size and SHA-256. Source records in the language manifest mark every companion file as excluded from the installer. See LICENSES/SOURCES.md for additional inputs needed to reproduce the data.','',
 'This is a scoped technical resource audit, not a whole-application SPDX inventory or a legal opinion. The original license terms remain authoritative.',''
];
return `${lines.join('\n')}${supplementalNotices}`;
}
async function main(){
  const existingNotices=await fs.readFile('THIRD_PARTY_NOTICES.md','utf8');
  if(!supplementalSection(existingNotices)) throw new Error('Missing hand-maintained language attribution section.');
  const manifest=JSON.parse(await fs.readFile('language-resource-manifest.json','utf8'));
  for(const item of npmNoticeFiles(manifest)){await fs.mkdir(item.directory,{recursive:true});await fs.copyFile(item.source,path.join(item.directory,item.name));}
  await fs.writeFile('THIRD_PARTY_NOTICES.md',renderLanguageNotices(manifest,supplementalSection(existingNotices)));
  console.log(`Wrote notices for ${noticePackages(manifest).length} npm packages.`);
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
