// Follows the guide in a browser, with the labels it names. Passwords come from the environment.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { env } from 'node:process';
const { chromium } = createRequire(`${env.PW_DIR}/`)('playwright');

mkdirSync('shots', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'en-US' });
page.setDefaultTimeout(20000);
const shot = name => page.screenshot({ path: `shots/${name}.png` });
const seen = async (step, locator) => {
  await locator.first().waitFor();
  console.log(`PASS ${step}`);
};
const button = name => page.getByRole('button', { name, exact: true });
const write = async sql => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(sql);
  await page.getByRole('button', { name: /^Run/ }).first().click();
};
try {
  await page.goto('http://localhost:8080');
  await page.locator('input[name=email]').fill('admin@example.invalid');
  await page.locator('input[name=name]').fill('Admin');
  await page.locator('input[name=password]').fill(env.ADMIN_PASSWORD);
  await shot('01-setup');
  await button('Create admin account').click();
  await page.locator('input[name=password]').waitFor({ state: 'detached' });
  await page.waitForLoadState('networkidle');
  console.log('PASS create admin account');
  await shot('02-home');
  const add = page.getByRole('link', { name: 'Add database' });
  console.log(`INFO "Add database" links on the first page: ${await add.count()}`);
  await add.first().click();
  await page.getByLabel('Name', { exact: true }).or(page.getByRole('textbox', { name: /^Name/ })).first().fill('YugabyteDB');
  await page.getByLabel('Database type').selectOption({ label: 'PostgreSQL' });
  await page.getByRole('textbox', { name: /Environment variable name for the connection URL/ }).fill('SALES_DB_URL');
  await page.getByRole('textbox', { name: /Schema name/ }).fill('public');
  await shot('03-form');
  await button('Add database').click();
  await seen('Database added, and the connection works', page.getByText('Database added, and the connection works'));
  await shot('04-added');

  await button('New').click();
  await page.getByRole('menuitem', { name: 'SQL query' }).or(page.getByRole('link', { name: 'SQL query' })).or(button('SQL query')).first().click();
  await page.locator('.cm-content').waitFor();
  console.log('PASS New, then SQL query');
  await write('UPDATE orders SET quantity = 0');
  await seen('UPDATE refused', page.getByText('Only read queries are allowed'));
  await shot('05-update');
  await write(`SELECT p.category, ROUND(SUM(o.total)::numeric, 2) AS revenue
FROM orders o
JOIN products p ON p.id = o.product_id
GROUP BY p.category
ORDER BY revenue DESC;`);
  await seen('grouped query', page.getByText('Widget'));
  await button('Charts and options').click();
  await shot('06-options');
  await page.getByRole('group', { name: 'Display type' }).getByRole('button', { name: 'Bars', exact: true }).click();
  await page.getByRole('textbox', { name: 'Question name' }).fill('Revenue by product category');
  await shot('07-editor');
  await button('Save question').click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Save', exact: true }) });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(/\/questions\/\d+$/);
  await page.waitForLoadState('networkidle');
  // Opened afresh, so the "Question saved" notice is not in the picture.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByText('Doohickey').first().waitFor();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1500);
  await shot('mijascope-question');
  console.log('PASS save as a question with a chart');
  await button('Add to a dashboard').click();
  await page.getByLabel('New dashboard name').fill('Sales');
  await button('Add to dashboard').click();
  await page.waitForURL(/\/dashboards\/\d+/);
  await page.getByText('Doohickey').first().waitFor();
  await shot('08-dashboard');
  console.log('PASS add to a dashboard');
} catch (error) {
  await shot('failed');
  console.log(await page.locator('body').ariaSnapshot());
  console.log(`FAIL ${error.message}`);
  process.exitCode = 1;
}
await browser.close();
