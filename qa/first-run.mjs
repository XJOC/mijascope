// Opens a fresh server the three ways a new visitor would and creates the first
// admin, to see where each way ends.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const IMAGE = 'ghcr.io/xjoc/mijhar:v2.20.0';
const address = execFileSync('hostname', ['-I'], { encoding: 'utf8' }).trim().split(' ')[0];
const ways = [
  { name: 'localhost', url: 'http://localhost:8080', flags: [] },
  { name: 'server address', url: `http://${address}:8080`, flags: [] },
  { name: 'server address, PUBLIC_URL set to it', url: `http://${address}:8080`, flags: ['-e', `PUBLIC_URL=http://${address}:8080`] },
];

const answers = () => fetch('http://localhost:8080/api/v1/health').then(r => r.ok, () => false);

mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [index, { name, url, flags }] of ways.entries()) {
  const id = execFileSync('docker', ['run', '-d', '-p', '8080:8080', ...flags, IMAGE], { encoding: 'utf8' }).trim();
  for (let i = 0; i < 100 && !await answers(); i++) await sleep(100);
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' });
  const page = await context.newPage();
  const refused = [];
  page.on('response', r => {
    if (r.status() >= 400) refused.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.fill('input[name=email]', 'owner@example.com');
  await page.fill('input[name=name]', 'Sample Owner');
  await page.fill('input[name=password]', 'a-long-sample-password');
  await page.click('button[type=submit]');
  await sleep(6000);
  await page.screenshot({ path: `shots/${index + 1}.png` });
  console.log(JSON.stringify({
    way: name,
    endsAt: page.url().replace(address, 'SERVER'),
    refused,
    cookies: (await context.cookies()).map(cookie => cookie.name),
    text: (await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 420),
  }));
  await context.close();
  execFileSync('docker', ['rm', '-f', id]);
}
await browser.close();
