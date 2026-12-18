# Draftbound Language Engine 0.3.0 core

This directory contains the independent, browser-safe ES module core. It imports no Electron APIs, filesystem modules, UI code, or dictionary binaries. The host injects local providers and per-check project data.

```js
import { createLanguageEngine } from './language-engine/index.mjs';

const engine = createLanguageEngine({
  providers: {
    hunspell: (words, { language, signal }) => localHunspellCheck(words, { language, signal }),
    orthosGrammar: (input) => orthosGrammarCheck(input) // Orthos grammar core; German only, see orthos-grammar/provider.mjs
  }
});

const report = await engine.check({
  text: 'Die Orks laufen zum Tor.',
  language: 'de-AT',
  profile: 'FICTION',
  sceneId: 'scene-id',
  revision: 8,
  projectId: 'project-id',
  lexicons: {
    world: [{ title: 'Goldheim', aliases: ['Aldor', 'Haus der Sterne'] }],
    projectWords: ['Nachtwache'],
    personalWords: ['Sternenwyrm'],
    fantasyEnabled: true
  },
  settings: { orthosGrammar: true, disabledRules: [] },
  signal: abortController.signal
});
```

The Hunspell adapter receives an array of unique unapproved words and `{ language, draftboundLanguage, signal, sceneId, revision }`; it may return an array of misspelled words or `{ misspelled, suggestions }`. The `orthosGrammar` provider is optional. It is asked only for German text when `settings.orthosGrammar` is true (the host sets it for every project since M5); without a provider the engine reports no grammar status. Its status (`ok`, `unavailable`, `pending`, `disabled`, `not-applicable`) appears in `providerStatus.orthosGrammar`. The engine passes `en-US` for the older `en` alias to its own lexicon code; spelling keeps `en` for the existing Hunspell adapter. There is no LanguageTool provider any more.

Each report includes `engineVersion`, scene/project/revision metadata, provider status, category counts, a bounded cache key, and findings with stable IDs, UTF-16 offsets, replacements, confidence, source, safety, ignore flags, and documentation IDs. Cache inputs include text, language, profile, effective settings, exact lexicon entries, provider revisions, and configuration revision. Project/world/personal words are accepted only for that check. Phrase aliases match their exact token sequence; spelling near a name is still checked and may receive a context-ranked suggestion.

`getAllRuleMetadata()` and `getRuleMetadata(id)` expose local help text and stable rule properties. `getExactLexiconWords()` returns exact word tokens from the supplied scopes for a dictionary overlay; `getExactLexiconEntries()` preserves phrase boundaries and precedence. `fantasyWords(language, enabled)` returns only the curated fantasy forms for immediate Tier 1 overlays, with no project or personal terms. The initial fantasy list is Draftbound-authored, contains 28 entries with explicit forms, and has no third-party lexicon source. `OFFICIAL_RULE_BASELINE` records the 2024 reference baseline but does not label these heuristics as official rules.

Rules label `SAFE`, `REVIEW_REQUIRED`, or `NO_AUTOFIX`. Local whitespace and punctuation findings require review because plain text cannot establish whether spacing carries layout or author intent; the engine also skips likely paragraph indentation, Markdown hard breaks, URI namespaces, clock times, and ellipses. A replacement alone never makes a finding safe. Grammar suggestions are advisory. Ignore helpers separately represent once, scene, project, and disabled-rule scopes.
