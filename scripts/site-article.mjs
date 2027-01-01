// Turns the Markdown of a comparison in `docs/` into HTML for the site. It knows only what
// those pages use and stops at anything else, so no line is ever published as it was typed.
const DOCS = 'https://github.com/XJOC/mijascope/blob/main/docs/';

/** The folder of each article on the site, and its document in `docs/`. */
export const ARTICLES = {
  metabase: 'metabase-comparison', compare: 'dashboard-tools-compared', dolt: 'dolt', litellm: 'litellm', glpi: 'glpi',
  'snipe-it': 'snipe-it', dify: 'dify',
};

const plain = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// One article links to another on the site itself, and to anything else on GitHub.
// A dashboard file to import is on the site too, where the link downloads it.
function address(to) {
  if (/^ready\/[a-z-]+\.json$/.test(to)) return `/${to}`;
  const [, name, arabic] = /^([a-z-]+)(\.ar)?\.md$/.exec(to) ?? [];
  const folder = Object.keys(ARTICLES).find(one => ARTICLES[one] === name);
  return folder ? `${arabic ? '/ar' : ''}/${folder}/` : new URL(to, DOCS);
}

function inline(text) {
  return plain(text)
    .replace(/`([^`]+)`/g, '<code dir="ltr">$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, to) => `<a href="${address(to)}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function table([head, , ...rows]) {
  // A range reads from its lowest figure to its highest in both languages.
  const cells = row => row.split('|').slice(1, -1)
    .map(cell => inline(cell.trim()).replace(/\([\d.,–]+\)/, '<span dir="ltr">$&</span>'));
  const titles = cells(head).map(cell => cell ? `<th scope="col">${cell}</th>` : '<td></td>');
  const body = rows.map(cells).map(([name, ...values]) =>
    `<tr><th scope="row">${name}</th>${values.map(value => `<td>${value}</td>`).join('')}</tr>`);
  return `<div class="table"><table><thead><tr>${titles.join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

/**
 * The measured columns of a table as bars, with ours in the first row. A column
 * counts as measured when each of its cells opens with a figure and its unit.
 */
function bars(text) {
  const [[, ...titles], , ...rows] = text.split('\n')
    .map(row => row.split('|').slice(1, -1).map(cell => cell.trim()));
  const charts = titles.map((title, column) => ({
    title, figures: rows.map(row => /^\*\*(([\d,.]+) [^*\d]+)\*\*/.exec(row[column + 1])),
  })).filter(({ figures }) => figures.every(Boolean));
  const drawn = charts.map(({ title, figures }) => {
    const values = figures.map(([, , figure]) => Number(figure.replaceAll(',', '')));
    const lines = figures.map(([, shown], row) => `<div${row ? '' : ' class="ours"'}><dt>${inline(rows[row][0])}</dt><dd>${shown}</dd>`
      + `<svg class="bar" aria-hidden="true" viewBox="0 0 ${Math.max(...values)} 1" preserveAspectRatio="none"><path d="M0 0h${values[row]}v1H0z"/></svg></div>`);
    return `<li><h3>${title}</h3><dl>${lines.join('')}</dl></li>`;
  });
  return `<ul>${drawn.join('')}</ul>`;
}

// A picture in `docs/assets` comes in two files, and the page shows the one of its theme. A phone
// gets the same screen as a phone shows it: the wide one shrinks there until nobody can read it.
function picture(alt, name) {
  const image = theme => `<a class="shot ${theme}" href="/docs/assets/${name}-${theme}.png"><picture>`
    + `<source media="(max-width: 600px)" srcset="/docs/assets/${name}-phone-${theme}.png" width="1170" height="2280">`
    + `<img src="/docs/assets/${name}-${theme}.png" width="1600" height="900" loading="lazy" alt="${plain(alt)}"></picture></a>`;
  return image('light') + image('dark');
}

function block(text) {
  const lines = text.split('\n');
  const shot = /^!\[([^\]"]*)\]\(assets\/([a-z-]+)-light\.png\)$/.exec(text);
  if (shot) return picture(shot[1], shot[2]);
  const heading = /^(#{1,3}) (.+)$/.exec(text);
  if (heading) {
    const [, { length: level }, title] = heading;
    // The question of the title keeps a line of its own.
    return `<h${level}>${level === 1 ? inline(title).replace(/([?؟]) /, '$1<br>') : inline(title)}</h${level}>`;
  }
  if (text.startsWith('```')) {
    // A wide command scrolls inside its box, and the keyboard has to reach it to scroll.
    return `<div class="command"><pre dir="ltr" tabindex="0"><code>${plain(lines.slice(1, -1).join('\n'))}</code></pre></div>`;
  }
  if (lines.every(line => line.startsWith('- '))) {
    return `<ul>${lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`;
  }
  if (lines.every((line, i) => line.startsWith(`${i + 1}. `))) {
    return `<ol>${lines.map(line => `<li>${inline(line.slice(line.indexOf(' ') + 1))}</li>`).join('')}</ol>`;
  }
  if (lines.every(line => line.startsWith('|'))) return table(lines);
  if (lines.length === 1 && /^[\p{L}*[]/u.test(text)) return `<p>${inline(text)}</p>`;
  throw new Error(`The site cannot show this yet: ${text}`);
}

// The heading of the section that counts its steps, so that the buttons of the page can lead there.
const STEPS = /<h2>(?=(?:(?!<h2>)[^])*?<h3>1\. )/;

/**
 * The opening, the first section up to its table, that table as bars, and the
 * rest. A page without a table has only its opening and the rest.
 */
export function article(markdown) {
  const blocks = markdown.trim().split(/\n{2,}/)
    // The link to the other language and the direction are part of the site's own page.
    .filter(text => !/^\[(?:العربية|English)\]\([a-z.-]+\.md\)$|^<\/?div[^>]*>$/.test(text));
  const section = blocks.findIndex(text => text.startsWith('## '));
  const numbers = blocks.findIndex(text => text.startsWith('|'));
  const html = (from, to) => blocks.slice(from, to).map(block).join('\n    ');
  if (numbers < 0) return { opening: html(0, section), rest: html(section).replace(STEPS, '<h2 id="steps">') };
  return { opening: html(0, section), measured: html(section, numbers), bars: bars(blocks[numbers]), rest: html(numbers) };
}
