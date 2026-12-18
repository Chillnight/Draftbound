# Addendum: source and scope review — 2026-10-06

This is a separate review addendum to the frozen grammar and spelling-policy v1 packages. It does not edit or replace either v1 candidate or sourcefacts file. All observations and proposed field scopes remain C / UNVERIFIED; nothing is imported or promoted. “Direct” below means that the cited source explicitly displays the recorded item. It does not establish runtime acceptance, a complete paradigm, or a locale unless stated.

## Intresse → Interesse: focused source verification

The existing source lookup is **enrichment-spelling-policy-20261006-v1:lookup:duden-intresse** for staging candidate **enrichment-spelling-policy-20261006-v1:05**. Its frozen record points to the Duden Schülerduden sample PDF and records the pair as source-listed false spelling → target. The original lookup date is 2026-10-06 and its result is CONFIRMED.

The exact PDF is [Duden, Schülerduden Rechtschreibung, Leseprobe](https://shop.duden.de/media/01/0e/4c/1687429216/Leseprobe_9783411051649_Sch%C3%BClerduden_Rechtschreibung_%28gebunden%29.pdf). Its final table is printed page 718 (PDF page 58 of 60), headed “111 im Deutschen besonders häufig falsch geschriebene Wörter und Fügungen.” The two columns are the correct spelling and false spellings; its entry places **Interesse** opposite **Interresse, Intresse**. The direct raw-URL open initially failed, but the indexed Duden PDF result opened and exposed the page and row.

The exact relation is also verifiable on Duden’s [Interresse false-spelling page](https://www.duden.de/haeufige_fehler/Interresse): it lists **Intresse** among the other false variants, links the correction to **Interesse**, and explains the single-r spelling with the Latin prefix *inter-*. This page is a direct online verification route if the PDF preview is unavailable.

There is no local copy of this Schülerduden PDF in the project source cache, and the frozen lookup has no PDF contentHash. The sourcefacts file hash **01005881c360d4f1efda2f7d6f875bd7750b08fd0b082984e6c43fe19f7b465d** pins the lookup metadata and recorded evidence only; it is not a hash of the PDF bytes. The verifiable Duden target page above supplies the independent source path. The relation does not depend on Hunspell rejection or absence from a word list.

A read-only schema-7 local refresh at 2026-10-06 21:15 UTC reports Intresse as NOT_COVERED in de-DE, de-AT, and de-CH, while Interesse is an exact eligible source entry in all three. Those are spelling-coverage observations only; each row has correctnessVerified: false. The cited Duden sources, not the local coverage result, support the pair.

## Direct-fact inventory and boundaries

The frozen grammar sourcefacts contain 152 direct observations across 46 candidate analyses representing 45 distinct lemma spellings. The remaining 212 observations are separately marked derivations and are not counted here. The 152 direct observations break down as follows:

| POS group | Direct observations | Candidate analyses |
|---|---:|---:|
| Verbs | 104 | 21 |
| Adjectives | 24 | 11 |
| Adverbs | 2 | 2 |
| Conjunctions | 5 | 5 |
| Pronouns | 14 | 4 |
| Prepositions | 3 | 3 |
| **Total** | **152** | **46** |

| Field | Count | Field | Count |
|---|---:|---|---:|
| auxiliary | 21 | case | 12 |
| comparative | 12 | governmentCase | 3 |
| indeclinable | 2 | pastParticiple | 22 |
| pos | 7 | preterite | 23 |
| separablePrefix | 2 | superlative | 12 |
| thirdPersonSingular | 22 | verbClass | 14 |
| **Total** | **152** | | |

“Unqualified” here means that the source lookup did not add a special sense, register, regional, or variant restriction to that exact observation. It never means a complete paradigm or unrestricted cross-locale validity. Exact source URLs and lookup IDs remain in the frozen per-lemma report.

### Observations that must retain reading, register, alternative, or locale scope

- **Modal verbs dürfen, können, müssen, sollen, wollen:** The source-listed third-person singular and preterite forms are exact surface observations. The auxiliary haben and participle forms (gedurft, gekonnt, gemusst, gesollt, gewollt) are scoped to standalone modal participle use. With another infinitive, the modal perfect uses an Ersatzinfinitiv. Do not infer a complete perfect paradigm from these entries.
- **backen:** Keep backt / bäckt and backte / buk as separate listed alternatives; buk is explicitly rare. gebacken and haben are scoped to the baking reading. The separate “kleben” reading has distinct forms and is not represented by these facts. Do not pair alternatives into paradigms.
- **fahren:** The direct sein fact belongs to the cited intransitive-motion entry. The candidate’s transitive vehicle-operation haben analysis is unsupported by that lookup and remains held.
- **erschrecken:** The recorded erschrickt – erschrak – ist erschrocken bundle is the strong intransitive analysis. The source also lists weak forms; this batch does not attach those forms or an auxiliary to the transitive reading.
- **schneiden:** The direct haben fact is limited to the cited reading. The separate “cut through” reading is described with sein; do not promote haben to a lemma-wide auxiliary.
- **senden:** Preserve the exact IDS label “stark/schwach” as source wording. The sandte / sendete and gesandt / gesendet alternatives are usage-conditioned; their pairings and runtime class mapping remain unresolved.
- **Comparatives/superlatives:** gesund has both listed comparative forms (gesünder, gesunder) with no distribution supplied, and the source gives a superlative stem rather than the proposed analytic phrase. krank likewise has a superlative stem (kränkste), while sauer has a suffix form (-ste), not the proposed analytic phrase. müde retains both listed superlatives (am müdesten, am müdsten). Do not normalize these into unsupported single forms.
- **Pronoun forms:** For lowercase jemand and niemand, keep each case attached to its exact listed surface. Accusative and dative each include a form identical to the lemma; the dative/genitive alternatives are separately listed. These 12 facts are form-level observations, not a complete paradigm or a lemma-wide case value. nichts and etwas are marked indeclinable only in their lowercase pronoun reading.
- **Preposition case:** The three governmentCase=genitive observations for während, trotz, and wegen are default-pattern claims only. Keep the cited dative conditions separate: während dative is regional (especially CH) and colloquial, with genitive often poorly marked; trotz dative is restricted/rare, including the pronominal form allem; wegen dative is colloquial, and some noun phrases lack a visible case marker. Do not flatten these into universally equivalent choices.
- **POS and lexical readings:** The direct POS facts classify offline and online as adverbs and obwohl, falls, sobald, sodass, and one während entry as conjunctions. Keep während’s conjunction and preposition candidate analyses separate; its preposition POS is not one of the seven direct POS facts. Keep sobald distinct from the phrase so bald, and preserve sodass / so dass as listed spelling variants rather than a prohibition.
- **ß-bearing source forms:** The lemma proposals wissen and vergessen retain their candidate locale scope AT/DE/CH, but their direct source surfaces weiß and vergaß are ß spellings. Review-scope proposal, not an explicit locale tag in these IDS lookups: for field import, scope those exact form observations to AT/DE. The source batch does not directly attest Swiss weiss or vergass; do not produce those by blind substitution or claim them as direct facts. The süß candidate is already scoped to AT/DE, and its Duden-listed süßer / am süßesten forms stay within that scope. Lemma scope and form scope must remain distinct.

### Exact observations without an additional source-specific sense/register condition

These are still limited to the cited entry and exact forms:

- The source-listed verb principal-part bundles are begegnen, braten, entscheiden, empfangen, überweisen, unterschreiben, vorbereiten, umsteigen, waschen, wissen, and vergessen. Their direct fields and values are recorded per lookup in the frozen report. vorbereiten and umsteigen also have directly listed separable prefixes. All remain selected principal parts, not complete paradigms. The ß-bearing forms under wissen and vergessen retain the locale limit above.
- Straightforward adjective form observations are sicher (sicherer; am sichersten), selbstständig (selbstständiger; am selbstständigsten), nervös (nervöser; am nervösesten), praktisch (praktischer; am praktischsten), reif (reifer; am reifsten), nützlich (nützlicher; am nützlichsten), and süß (süßer; am süßesten, AT/DE only). These are source-listed forms, not productive generation rules.
- The 12 jemand / niemand case entries have no source-specific register or regional restriction, but remain exact surface-to-case analyses as described above.

## Current local snapshots

The schema-7 read-only refreshes are separate files; the older frozen v1 snapshots were not overwritten:

- Grammar: lexicon/review/enrichment-grammar-20261006-v1-schema7-local-gap-refresh.json — 51/51 morphology gaps; 0 uncovered in claimed regions; 0 errors; 0 ambiguities; 26 official-reference observations. A gap denotes missing grammar metadata, not spelling error.
- Spelling: lexicon/review/enrichment-spelling-policy-20261006-v1-schema7-local-gap-refresh.json — 10/10 input surfaces not covered in the proposed regions; 0 targets not covered; 0 errors; 0 ambiguities. This reports coverage only and does not verify any correction pair.


