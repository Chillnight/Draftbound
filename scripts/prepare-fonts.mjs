import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontPackages } from '../fonts.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dest = path.join(root, 'public', 'fonts');
await fs.mkdir(dest, { recursive: true });
let css = '';
for (const [family, pkg] of Object.entries(fontPackages)) {
  const source = path.join(root, 'node_modules', '@fontsource', pkg);
  for (const weight of [400, 700]) for (const style of ['normal', 'italic']) {
    const file = `${pkg}-latin-${weight}-${style}.woff2`;
    await fs.copyFile(path.join(source, 'files', file), path.join(dest, file));
    css += `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;src:url('/fonts/${file}') format('woff2')}\n`;
  }
  let license = await fs.readFile(path.join(source, 'LICENSE'), 'utf8');
  if (pkg === 'source-serif-4' && !license.includes('Adobe Systems Incorporated')) {
    // Fontsource omits the copyright and reserved name embedded in these four fonts.
    license = license.replace('Google Inc.', 'Google Inc.\n© 2014 - 2021 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name ‘Source’.');
  }
  await fs.writeFile(path.join(dest, pkg + '-LICENSE.txt'), license);
}
await fs.writeFile(path.join(root, 'public', 'fonts.css'), css);
console.log('16 lokale Schriftdateien und ihre Lizenzen vorbereitet.');
