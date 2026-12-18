# Quellpaket und Nachbau / Source companion and rebuild

## Deutsch

Unter [GitHub Releases](https://github.com/Chillnight/Draftbound/releases) findest du das Setup und das zugehörige Archiv Draftbound-<Version>-Sources.zip. Wähle dieselbe Versionsnummer wie in Draftbound unter Hilfe → Lizenzen und Quellen. Im ZIP liegen der Ordner mit den Sprachquellen, die Lizenztexte unter legal und der Quellstand der Anwendung unter candidate. Den Code findest du auch im Git-Tag v<Version>.

Der unveränderte Quellcode von Hunspell 1.6.2 steht unter MPL 1.1 zur Verfügung. Er liegt im Sprachquellenordner unter source-jars/hunspell-v1.6.2-source.zip. Die Hinweise zur Erstellung und die Verweise auf die Originaldateien stehen unter build-recipes/Hunspell.md.

## English

Download Draftbound-<version>-Sources.zip from the [release matching the application version](https://github.com/Chillnight/Draftbound/releases). It includes Draftbound-<version>-Sources, a legal directory and the application source in candidate. The same code is available from the Git tag v<version>. Use SOURCE-CONTENTS.json and the separateSourceCompanion entries in the language manifest to check the sizes and SHA-256 digests of the eight language inputs. Check the ZIP itself against SHA384SUMS.txt. The digests can detect a damaged download. They do not authenticate the publisher.

**Hunspell 1.6.2 source is available under MPL 1.1** in the matching release at source-jars/hunspell-v1.6.2-source.zip inside the language source directory. Draftbound uses the unmodified engine supplied with hunspell-asm 4.0.2. The wrapper source is in the same directory. The original alternative license options are preserved. See build-recipes/Hunspell.md for the pinned upstream scripts, sizes and checksums.

## Rebuild notes

- **Orthos 2026.11.3**. Unpack source-bundles/orthos-de-2026.11.3-source.zip. In source-bundle, use Node.js 24 to run `node tools/source-bundle/write-inventory.mjs --verify`, then `node tools/source-bundle/build-source-bundle.mjs --verify`. For output use `node tools/source-bundle/build-source-bundle.mjs --out ../Orthos-Rebuilt` in a fresh location. See README.md and reference/ot3-expected-pins.json. The four data files reproduce exactly. The generated notice and manifest report the filtered source database instead of the original master. The verifier checks these documented differences separately.
- **OpenThesaurus**. Keep candidate at the root of the extracted ZIP. Copy candidate/tools/thesaurus to tools/thesaurus at the root. Unpack openthesaurus.txt from source-bundles/openthesaurus/OpenThesaurus-Textversion.zip into data/external/openthesaurus/unzipped/ and keep its license. From the root, run `node tools/thesaurus/build-thesaurus.mjs --verify`. The script uses the morphology, ranking and thesaurus modules in candidate and compares its result with the packaged data and manifest. To write a fresh copy, run `node tools/thesaurus/build-thesaurus.mjs --out Synonyms`. Expected openthesaurus-de.json size is 1,835,700 bytes with SHA-256 af24a2f8a5765c38ed74c9079274bde85d5b72ddfb7c9fc3548594175d3907af.
- **German POS dictionary**. The german-pos-dict 1.2.4 ZIP in source-jars includes the original german.dict, german.info, german_synth.dict and german_synth.info resources. Use the files as supplied and compare the morphology-de pins. See the upstream README for data generation dependencies.
- **Orthos grammar**. See candidate/CONTRIBUTING.md for the Rust build and the module digest.

The MIT license in candidate/LICENSE applies to Draftbound code and documentation. Language data and third-party components keep their own terms. See THIRD-PARTY.md, THIRD_PARTY_NOTICES.md and LICENSES/RUNTIME.md for the individual notices.
