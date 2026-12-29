// Writes the English and Arabic pages from the one bilingual source, so each
// language has its own address and can be read before any script runs.
//
// In `site/index.html`, `data-ar` holds the Arabic of an element that contains
// only text, and `data-ar-<name>` the Arabic value of the attribute `<name>`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const TAG = /<[a-z][^<>]*>/gi;
const MARK = / data-ar(?:-([a-z-]+))?="([^"]*)"/g;
const ADDRESS = / (href|src|srcset)="(?!https?:|[#/.])([^"]*)"/g;

function arabicTag(tag) {
  const marks = [...tag.matchAll(MARK)].filter(([, name]) => name);
  const translated = new Set(marks.map(([, name]) => name));
  // The Arabic page sits one folder deeper than the files it shares.
  let result = tag.replace(ADDRESS, (all, name, path) => translated.has(name) ? all : ` ${name}="../${path}"`);
  for (const [mark, name, value] of marks) {
    const plain = new RegExp(` ${name}="[^"]*"`);
    result = result.replace(mark, '');
    if (!plain.test(result)) throw new Error(`Nothing to translate: ${name} in ${tag}`);
    result = result.replace(plain, () => ` ${name}="${value}"`);
  }
  return result;
}

function arabic(source) {
  let left = source.match(/ data-ar="/g).length;
  const page = source.replace(TAG, arabicTag)
    .replace(/(<(\w+)[^<>]*?) data-ar="([^"]*)"([^<>]*>)[^<]*(?=<\/\2>)/g, (_, open, _name, text, close) => {
      left -= 1;
      return open + close + text;
    });
  if (left) throw new Error(`${left} translated elements hold more than text`);
  return page;
}

const [out] = process.argv.slice(2);
const source = readFileSync('site/index.html', 'utf8');
mkdirSync(`${out}/ar`, { recursive: true });
writeFileSync(`${out}/index.html`, source.replace(MARK, ''));
writeFileSync(`${out}/ar/index.html`, arabic(source));
