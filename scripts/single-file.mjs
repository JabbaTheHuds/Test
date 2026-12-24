/** Packs the build into dist/fourth-rank.html, one file that opens without a server. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
let html = readFileSync(join(dist, 'index.html'), 'utf8');

const css = (path) =>
  readFileSync(join(dist, path), 'utf8')
    // Browsers that run this game all read woff2, and its text is Latin only.
    .replace(/@font-face\s*{[^}]*}/g, (rule) => (/-latin-(wght|400)-normal/.test(rule) ? rule : ''))
    .replace(/,\s*url\([^)]*\.woff\)\s*format\(["']?woff["']?\)/g, '')
    .replace(/url\(([^)]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(join(dist, 'assets', f.replace(/["']/g, '').split('/').pop())).toString('base64')})`);

let script = '';
html = html
  .replace(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g, (_, f) => `<style>${css(f)}</style>`)
  .replace(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g, (_, f) => {
    script = readFileSync(join(dist, f), 'utf8').replace(/<\/script/gi, '<\\/script');
    return '';
  });
if (!script || /(src|href)="\.\//.test(html)) throw new Error('Some assets were not inlined');
html = html.replace('</body>', () => `<script type="module">${script}</script>\n</body>`);
writeFileSync(join(dist, 'fourth-rank.html'), html);
console.log(`dist/fourth-rank.html  ${(html.length / 1024).toFixed(0)} kB`);
