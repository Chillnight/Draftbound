import hunspell from 'hunspell-asm';
import fs from 'node:fs/promises';
async function localDictionary(code) {
  const affBytes = await fs.readFile(new URL(`./dictionaries/${code}_frami.aff`, import.meta.url));
  const dicBytes = await fs.readFile(new URL(`./dictionaries/${code}_frami.dic`, import.meta.url));
  const encoding = /SET\s+([^\s]+)/.exec(affBytes.toString('latin1'))?.[1] || 'UTF-8';
  const decoder = new TextDecoder(encoding);
  return { default: { aff: Buffer.from(decoder.decode(affBytes).replace(/SET\s+[^\s]+/, 'SET UTF-8')), dic: Buffer.from(decoder.decode(dicBytes)) } };
}
const dictionaries = { 'de-AT': () => localDictionary('de_AT'), 'de-DE': () => localDictionary('de_DE'), 'de-CH': () => localDictionary('de_CH'), en: () => import('dictionary-en') };
let factoryPromise;
const engines = new Map();
async function engine(language) {
  if (!dictionaries[language]) throw new Error('Unbekanntes Wörterbuch.');
  if (!engines.has(language)) {
    const pending = (async () => {
      factoryPromise ||= hunspell.loadModule({ timeout: 15000 });
      const [factory, { default: dictionary }] = await Promise.all([factoryPromise, dictionaries[language]()]);
      const aff = factory.mountBuffer(dictionary.aff, `${language}.aff`), dic = factory.mountBuffer(dictionary.dic, `${language}.dic`);
      const spell = factory.create(aff, dic); factory.unmount(aff); factory.unmount(dic);
      return { spell, cache: new Map() };
    })();
    engines.set(language, pending);
    pending.catch(() => engines.delete(language));
  }
  return engines.get(language);
}
export async function checkSpelling(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.words) || input.words.length > 15000) throw new Error('Maximal 15.000 Wörter pro Prüfung.');
  const { spell, cache } = await engine(input.language);
  const misspelled = [];
  for (const word of new Set(input.words)) {
    if (typeof word !== 'string' || word.length > 100 || !/^[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*$/u.test(word)) throw new Error('Ungültiges Wort.');
    let correct = cache.get(word);
    if (correct === undefined) { correct = spell.spell(word); if (cache.size > 100000) cache.clear(); cache.set(word, correct); }
    if (!correct) misspelled.push(word);
  }
  return { dictionary: input.language, engine: 'Hunspell', misspelled };
}
export async function spellingSuggestions(input) {
  if (!input || typeof input.word !== 'string' || input.word.length > 80 || !/^[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*$/u.test(input.word)) throw new Error('Ungültiges Wort.');
  const { spell } = await engine(input.language);
  return { word: input.word, suggestions: spell.suggest(input.word).slice(0, 8) };
}
