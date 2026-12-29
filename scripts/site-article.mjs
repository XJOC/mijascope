// Turns the Markdown of `docs/metabase-comparison.md` into HTML for the site. It knows only what
// that page uses and stops at anything else, so no line is ever published as it was typed.
const DOCS = 'https://github.com/XJOC/mijhar/blob/main/docs/';

const plain = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text) {
  return plain(text)
    .replace(/`([^`]+)`/g, '<code dir="ltr">$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, to) => `<a href="${new URL(to, DOCS)}">${label}</a>`)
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

function block(text) {
  const lines = text.split('\n');
  const heading = /^(#{1,3}) (.+)$/.exec(text);
  if (heading) {
    const [, { length: level }, title] = heading;
    // The question of the title keeps a line of its own.
    return `<h${level}>${level === 1 ? inline(title).replace(/([?؟]) /, '$1<br>') : inline(title)}</h${level}>`;
  }
  if (text.startsWith('```')) return `<pre dir="ltr"><code>${plain(lines.slice(1, -1).join('\n'))}</code></pre>`;
  if (lines.every(line => line.startsWith('- '))) {
    return `<ul>${lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`;
  }
  if (lines.every(line => line.startsWith('|'))) return table(lines);
  if (lines.length === 1 && /^[\p{L}*[]/u.test(text)) return `<p>${inline(text)}</p>`;
  throw new Error(`The site cannot show this yet: ${text}`);
}

/** The opening, the first section up to its table, and the rest. */
export function article(markdown) {
  const blocks = markdown.trim().split(/\n{2,}/)
    // The link to the other language and the direction are part of the site's own page.
    .filter(text => !/^\[[^\]]+\]\(metabase-comparison[a-z.]*\.md\)$|^<\/?div[^>]*>$/.test(text));
  const section = blocks.findIndex(text => text.startsWith('## '));
  const numbers = blocks.findIndex(text => text.startsWith('|'));
  const html = (from, to) => blocks.slice(from, to).map(block).join('\n    ');
  return { opening: html(0, section), measured: html(section, numbers), rest: html(numbers) };
}
