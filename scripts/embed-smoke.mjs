// Real-browser test of public/embed/nexusluma.js on a simulated EXTERNAL sales domain.
// https://sales.test = the merchant's own site; https://app.test = the Nexus Luma site serving the script.
// Network is intercepted (no real requests). Usage: CHROME_PATH=… node scripts/embed-smoke.mjs
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SCRIPT = readFileSync(new URL('../public/embed/nexusluma.js', import.meta.url), 'utf8');
const NLC = '0b7c9a2e-5d4f-4e3a-9b1c-2d3e4f5a6b7c.AbCdEfGhIjKlMnOpQrStUv';
const head = '<script src="https://app.test/embed/nexusluma.js" defer></script>';
const PAGES = {
  '/': `<html><head>${head}</head><body>
    <a id="pay" href="https://app.test/pay/smart-credit">Buy Now</a>
    <a id="pay2" href="https://app.test/pay/smart-credit?utm=x">Buy Now 2</a>
    <a id="data" data-nexusluma-buy="smart-credit" href="#">Get it</a>
    <button id="btn" data-nexusluma-buy="smart-credit">Button</button>
    <a id="other" href="https://example.com/pay/smart-credit">Not ours</a>
    <a id="nav" href="/page2">Next page</a>
    <script>setTimeout(function(){var a=document.createElement('a');a.id='late';a.href='https://app.test/pay/smart-credit';a.textContent='late';document.body.appendChild(a)},50)</script>
  </body></html>`,
  '/page2': `<html><head>${head}</head><body><a id="pay" href="https://app.test/pay/smart-credit">Buy Now</a></body></html>`,
  '/thanks': `<html><head>${head}</head><body><div id="box" data-nexusluma-download></div></body></html>`,
};

const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) failures.push(name); };

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('https://app.test/embed/nexusluma.js', (r) => r.fulfill({ body: SCRIPT, contentType: 'application/javascript' }));
await page.route('https://app.test/api/access**', (r) => r.fulfill({
  json: { valid: true, productName: 'Smart Credit DIY Playbook <b>x</b>', status: 'ready', downloadUrl: 'https://app.test/access?t=tok123' },
  headers: { 'access-control-allow-origin': 'https://sales.test' },
}));
await page.route('https://sales.test/**', (r) => {
  const path = new URL(r.request().url()).pathname;
  return PAGES[path] ? r.fulfill({ body: PAGES[path], contentType: 'text/html' }) : r.fulfill({ status: 404, body: 'nf' });
});

const href = (id) => page.getAttribute(`#${id}`, 'href');
const want = `https://app.test/pay/smart-credit?nlc=${encodeURIComponent(NLC)}`;

// 1. Visitor arrives from an affiliate /go link
await page.goto(`https://sales.test/?nlc=${encodeURIComponent(NLC)}`);
await page.waitForTimeout(200);
check('plain pasted Pay URL gets the signed click code', (await href('pay')) === want, await href('pay'));
check('Pay URL with its own query keeps a clean Pay URL + code', (await href('pay2')) === want, await href('pay2'));
check('data-nexusluma-buy link is wired', (await href('data')) === want, await href('data'));
check('links to other domains are untouched', (await href('other')) === 'https://example.com/pay/smart-credit');
check('buttons added after load are wired', (await href('late')) === want, await href('late'));
const [req] = await Promise.all([page.waitForRequest((r) => r.url().startsWith('https://app.test/pay/'), { timeout: 2000 }).catch(() => null), page.click('#btn')]);
check('a <button> with data-nexusluma-buy navigates to the Pay URL with the code', req?.url() === want, req?.url());

// 2. Visitor browses to another page of the sales site (no nlc in the URL)
await page.goto('https://sales.test/page2');
await page.waitForTimeout(100);
check('attribution persists across pages of the sales site', (await href('pay')) === want, await href('pay'));

// 3. Forged/garbled code in the URL is ignored (remembered valid code kept)
await page.goto('https://sales.test/page2?nlc=not-a-real-code');
await page.waitForTimeout(100);
check('invalid nlc values are ignored', (await href('pay')) === want, await href('pay'));

// 4. Thank-you page after a verified payment
await page.goto('https://sales.test/thanks?nl_access=tok123&order=1');
await page.waitForSelector('#box a');
check('download box shows the product name as text (no HTML injection)', (await page.textContent('#box h3')) === 'Smart Credit DIY Playbook <b>x</b>');
check('download button links to the secure access page', (await page.getAttribute('#box a', 'href')) === 'https://app.test/access?t=tok123');
check('access token is removed from the address bar', !page.url().includes('nl_access') && page.url().includes('order=1'), page.url());
await page.reload();
await page.waitForSelector('#box a');
check('thank-you page still works after a refresh', (await page.getAttribute('#box a', 'href')) === 'https://app.test/access?t=tok123');

check('no JavaScript errors', errors.length === 0, errors.join('; '));
await browser.close();
if (failures.length) { console.error(`EMBED SMOKE FAILED: ${failures.length}`); process.exit(1); }
console.log('EMBED SMOKE PASSED');
