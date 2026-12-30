// Writes each page in English and Arabic from one bilingual source, so each
// language has its own address and can be read before any script runs.
//
// In the sources, `data-ar` holds the Arabic of an element that contains
// only text, and `data-ar-<name>` the Arabic value of the attribute `<name>`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ARTICLES, article } from './site-article.mjs';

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

const english = source => source.replace(MARK, '');

/** Puts `values` in place of the comments that name them, and stops when one is missing. */
function fill(page, kind, values) {
  return page.replace(new RegExp(`<!-- ${kind}: (\\w+) -->`, 'g'), (_, name) => {
    if (!values[name]) throw new Error(`Nothing to put at ${kind}: ${name}`);
    return values[name];
  });
}

/** Moves a page into the folder `name` beside the home page of its language. */
function inside(name, page) {
  return page
    .replace(TAG, tag => tag.replace(/ (href|src|srcset)="(?!https?:|[#/])([^"]*)"/g, ' $1="../$2"'))
    .replace(/(<a [^<>]*href=")#/g, '$1../#')
    .replace(/(<a id="language" href="[^"]*)"/, `$1${name}/"`);
}

const [out] = process.argv.slice(2);
function write(folder, page) {
  mkdirSync(`${out}/${folder}`, { recursive: true });
  writeFileSync(`${out}/${folder}index.html`, page);
}

const home = readFileSync('site/index.html', 'utf8');
write('', english(home));
write('ar/', arabic(home));

const shared = Object.fromEntries(Object.entries({
  header: /<svg hidden[\s\S]*<\/header>/,
  actions: /<div class="actions row">[\s\S]*?<\/div>/,
  measures: /<ul>\s*<li>\s*<h3[\s\S]*?<\/ul>/,
  footer: /<footer[\s\S]*<\/footer>/,
}).map(([name, part]) => [name, part.exec(home)?.[0]]));
function withArticle(page, file) {
  const parts = article(readFileSync(`docs/${file}.md`, 'utf8'));
  // An article with its own steps does not send its reader away to those of the home page.
  const own = parts.rest.includes('id="steps"') ? page.replaceAll('class="button" href="../#install"', 'class="button" href="#steps"') : page;
  return fill(own, 'article', parts);
}
for (const [folder, document] of Object.entries(ARTICLES)) {
  const page = fill(readFileSync(`site/${folder}.html`, 'utf8'), 'home', shared);
  write(`${folder}/`, withArticle(inside(folder, english(page)), document));
  write(`ar/${folder}/`, withArticle(inside(folder, arabic(page)), `${document}.ar`));
}
