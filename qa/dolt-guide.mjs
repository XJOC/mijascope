// Follows docs/dolt.md and docs/dolt.ar.md: their own commands and queries, typed
// into the real screens of the published image. Needs the Dolt that
// dolt-picture.mjs left running, published on port 3306.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const EN = {
  doc: 'docs/dolt.md', locale: 'en-US', email: 'Email', name: 'Name', password: 'Password', create: 'Create admin account',
  add: 'Add database', kind: 'Database type', here: 'Enter the connection here', host: 'Host', port: 'Port', user: 'User', database: 'Database name',
  added: 'Database added, and the connection works', fresh: 'New', sql: 'SQL query', run: 'Run', options: 'Charts and options', form: 'Display type',
  forms: ['Line', 'KPI', 'Table', 'Bars'], title: 'Question name', save: 'Save question', confirm: 'Save',
  toBoard: 'Add to a dashboard', boardName: 'New dashboard name', place: 'Add to dashboard',
};
const AR = {
  doc: 'docs/dolt.ar.md', locale: 'ar-SA', email: 'البريد', name: 'الاسم', password: 'كلمة المرور', create: 'إنشاء حساب المدير',
  add: 'أضف قاعدة بيانات', kind: 'نوع القاعدة', here: 'أدخل الاتصال هنا', host: 'العنوان', port: 'المنفذ', user: 'المستخدم', database: 'اسم قاعدة البيانات',
  added: 'أُضيفت القاعدة، والاتصال ناجح', fresh: 'جديد', sql: 'استعلام SQL', run: 'تشغيل', options: 'الأشكال والخيارات', form: 'نوع العرض',
  forms: ['خطي', 'مؤشر (KPI)', 'جدول', 'أعمدة'], title: 'اسم السؤال', save: 'حفظ السؤال', confirm: 'حفظ',
  toBoard: 'أضف إلى لوحة', boardName: 'اسم اللوحة الجديدة', place: 'أضف إلى اللوحة',
};
const BOARD = 'Price list history';
const NAMES = ['Average price after each commit', 'Price changes on record', 'Biggest price changes', 'Commits by author'];
// A value each result must show.
const SEEN = ['34.17', '67', 'Headphones', 'Sam Stock'];

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const root = sql => docker(['run', '--rm', '-i', '--network', 'host', 'mariadb:11.8', 'mariadb', '--skip-ssl', '-h127.0.0.1', '-P3306', '-uroot', '-psample-root', '-N', '-B', 'shop'], sql);
const blocks = (file, language) => [...readFileSync(file, 'utf8').matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)```', 'g'))].map(found => found[1].trim());

const readerPassword = randomBytes(16).toString('hex');
const adminPassword = randomBytes(16).toString('hex');
const [account, ...queries] = blocks(EN.doc, 'sql');
const view = queries.pop();
if (queries.length !== 4) throw new Error(`expected four queries, found ${queries.length}`);
root("DROP USER 'reader'@'%';");
root(account.replace('choose-a-password', readerPassword));
root(view);
console.log('PASS the account and the view, as the page writes them');

mkdirSync('shots', { recursive: true });
const browser = await chromium.launch();

async function fetchBoard(page) {
  const id = Number(/\/dashboards\/(\d+)/.exec(page.url())[1]);
  const view = await (await page.request.get(`http://localhost:8080/api/v1/dashboards/${id}`)).json();
  return { boards: id, cards: view.widgets.length };
}

async function follow(words) {
  const tag = words.locale.slice(0, 2);
  const [command] = blocks(words.doc, 'sh');
  execFileSync('bash', ['-c', command], { stdio: 'pipe' });
  for (let i = 0; !(await fetch('http://localhost:8080/api/v1/health').catch(() => null))?.ok; i += 1) {
    if (i === 100) throw new Error(docker(['logs', 'mijhar']));
    await sleep(200);
  }
  console.log(`PASS ${tag} docker command`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: words.locale, colorScheme: 'light' });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const button = name => page.getByRole('button', { name, exact: true });
  const write = async sql => {
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.keyboard.insertText(sql);
    // The completion list would otherwise take the next key or cover a button.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: new RegExp(`^${words.run}`) }).first().click();
  };
  const newSql = async () => {
    await button(words.fresh).click();
    await page.getByRole('menuitem', { name: words.sql }).or(page.getByRole('link', { name: words.sql })).or(button(words.sql)).first().click();
    await page.locator('.cm-content').waitFor();
  };
  try {
    await page.goto('http://localhost:8080');
    await page.getByRole('textbox', { name: words.email }).fill('admin@example.invalid');
    await page.getByRole('textbox', { name: words.name }).fill('Admin');
    await page.locator('input[name=password]').fill(adminPassword);
    await button(words.create).click();
    await page.getByRole('link', { name: words.add }).first().click();
    await page.getByRole('textbox', { name: words.name }).first().fill('Shop');
    await page.getByLabel(words.kind).selectOption({ label: words.kind === EN.kind ? 'MySQL or MariaDB' : 'MySQL أو MariaDB' });
    if (!(await page.getByRole('radio', { name: words.here }).isChecked())) throw new Error('"Enter the connection here" is not already chosen');
    await page.getByRole('textbox', { name: words.host }).fill('host.docker.internal');
    await page.getByLabel(words.port).fill('3306');
    await page.getByRole('textbox', { name: words.user }).fill('reader');
    await page.locator('input[type=password]').fill(readerPassword);
    await page.getByRole('textbox', { name: words.database }).fill('shop');
    await button(words.add).click();
    await page.getByText(words.added).waitFor();
    console.log(`PASS ${tag} database added`);
    await page.screenshot({ path: `shots/${tag}-added.png` });

    for (const [i, query] of queries.entries()) {
      await newSql();
      await write(query);
      await page.getByText(SEEN[i]).first().waitFor();
      await button(words.options).first().click();
      await page.getByRole('group', { name: words.form }).getByRole('button', { name: words.forms[i], exact: true }).click();
      await page.getByRole('textbox', { name: words.title }).fill(NAMES[i]);
      await page.screenshot({ path: `shots/${tag}-query-${i + 1}.png` });
      await button(words.save).click();
      await page.getByRole('dialog').getByRole('button', { name: words.confirm, exact: true }).click();
      await page.waitForURL(/\/questions\/\d+$/);
      await button(words.toBoard).click();
      const dialog = page.getByRole('dialog');
      if (i === 0) await dialog.getByRole('textbox', { name: words.boardName }).fill(BOARD);
      else await dialog.getByText(BOARD, { exact: true }).click();
      await page.screenshot({ path: `shots/${tag}-place-${i + 1}.png` });
      await dialog.getByRole('button', { name: words.place, exact: true }).click();
      await page.waitForURL(/\/dashboards\/\d+/);
      console.log(`PASS ${tag} query ${i + 1} run, drawn as ${words.forms[i]}, saved and put on the dashboard`);
    }

    for (const [i, name] of NAMES.entries()) {
      const card = page.getByRole('region', { name, exact: true });
      // The line is a drawing under the card's name; the other three write their values.
      await (i === 0 ? card.getByRole('img', { name }) : card.getByText(SEEN[i]).first()).waitFor();
    }
    const cards = await fetchBoard(page);
    if (cards.boards !== 1 || cards.cards !== 4) throw new Error(`expected one dashboard with four cards, found ${JSON.stringify(cards)}`);
    console.log(`PASS ${tag} one dashboard holds the four cards`);
    await page.screenshot({ path: `shots/${tag}-dashboard.png`, fullPage: true });

    await newSql();
    await write("SELECT * FROM products AS OF TIMESTAMP('2026-10-31')");
    const refused = page.getByRole('alert').first();
    await refused.waitFor();
    console.log(`PASS ${tag} AS OF refused: ${await refused.innerText()}`);
    await write('SELECT name, price FROM prices_end_of_october ORDER BY id');
    await page.getByText('Office chair').first().waitFor();
    console.log(`PASS ${tag} the view answers`);
    await page.screenshot({ path: `shots/${tag}-view.png` });
  } catch (error) {
    await page.screenshot({ path: `shots/${tag}-failed.png` });
    console.log(await page.locator('body').ariaSnapshot());
    console.log(`FAIL ${tag} ${error.message}`);
    process.exitCode = 1;
  }
  await context.close();
  docker(['rm', '-f', 'mijhar']);
  docker(['volume', 'rm', 'mijhar-data']);
}

for (const words of [EN, AR]) await follow(words);
await browser.close();
