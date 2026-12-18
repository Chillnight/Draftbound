// Hands a text to the author as a file (the browser's download). Shared by the panel sections that export raw values (the style
// compass, package M2-S, and the dialogue section, package M3-3); the text is never sent anywhere else.

import { element } from './dom-helpers.mjs';

/**
 * @param {Document} doc
 * @returns {(text: string, filename: string) => void}
 */
export function browserDownload(doc) {
  return (text, filename) => {
    const view = doc.defaultView;
    const url = view.URL.createObjectURL(new view.Blob([text], { type: 'application/json' }));
    const link = element(doc, 'a', { attrs: { href: url, download: filename } });
    link.click();
    view.URL.revokeObjectURL(url);
  };
}
