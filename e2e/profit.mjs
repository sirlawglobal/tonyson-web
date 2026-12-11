/**
 * Browser end-to-end tests for profit and margin, in a REAL Chrome against the REAL API. Payments use the API's development
 * simulator. Orders are placed through the API; everything about reading profit is checked on the admin screens.
 *
 * Needs running: the API (4000) on a database with the seeded delivery zones (npm run seed:catalogue), a Super Admin
 * (npm run seed:super-admin), and the admin app (3001). Exact figures assume no other paid orders exist in that database.
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:profit
 *
 * Optional: CHROME_PATH, ADMIN_URL, API_URL, SHOTS. It creates products, a customer and orders; products are archived at the end.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const STORE = process.env.STORE_URL ?? 'http://localhost:3000';
const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3001';
const API = process.env.API_URL ?? 'http://localhost:4000';
const SA_EMAIL = process.env.SEED_ADMIN_EMAIL;
const SA_PASSWORD = process.env.SEED_ADMIN_PASSWORD;
const SHOTS = process.env.SHOTS;
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => p && existsSync(p));

if (!SA_EMAIL || !SA_PASSWORD) {
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of profit.mjs).');
  process.exit(2);
}
if (!CHROME) {
  console.error('No Chrome/Edge found. Set CHROME_PATH.');
  process.exit(2);
}
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/* ------------------------------- tiny harness ------------------------------- */
const results = [];
let currentPage = null;
async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  \u2713 ${name} (${Date.now() - started} ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  \u2717 ${name}\n      ${String(err.message).split('\n').slice(0, 6).join('\n      ')}`);
    if (SHOTS && currentPage) await currentPage.screenshot({ path: `${SHOTS}/FAIL-${name.replace(/\W+/g, '-').slice(0, 60)}.png` }).catch(() => {});
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const tag = Math.random().toString(36).slice(2, 7);
const PASSWORD = 'Passw0rd!e2e';
const phone = () => `080${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

async function raw(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${API}/api/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}
const adminLogin = await raw('POST', '/admin/auth/login', { body: { email: SA_EMAIL, password: SA_PASSWORD } });
if (adminLogin.status !== 200) throw new Error(`API admin login failed: ${adminLogin.status}`);
const admin = (method, path, body, headers) => raw(method, path, { token: adminLogin.body.accessToken, body, headers });

async function newCustomer(label, name) {
  const email = `e2e-${label}-${tag}@example.com`;
  const reg = await raw('POST', '/auth/register', { body: { name, email, phone: phone(), password: PASSWORD }, headers: { 'user-agent': `e2e-agent-${label}-${tag}` } });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  let token = reg.body.accessToken;
  return {
    email, name, id: reg.body.user.id,
    call: async (method, path, body, key) => {
      let r = await raw(method, path, { token, body, headers: key ? { 'Idempotency-Key': key } : undefined });
      if (r.status === 401) {
        token = (await raw('POST', '/auth/login', { body: { email, password: PASSWORD } })).body.accessToken;
        r = await raw(method, path, { token, body, headers: key ? { 'Idempotency-Key': key } : undefined });
      }
      return r;
    },
  };
}

const zone = (await raw('GET', '/delivery-zones')).body?.[0];
if (!zone) throw new Error('No delivery zones: run npm run seed:catalogue first.');
const categoryId = (await raw('GET', '/categories')).body.find((c) => !c.parentId)?.id;
const mk = async (label, price, costPrice) => {
  const res = await admin('POST', '/admin/products', { name: `E2E Profit ${label} ${tag}`, slug: `e2e-pf-${label.toLowerCase()}-${tag}`, description: 'Created by the profit browser test.', categoryId, sku: `E2E-PF-${label}-${tag}`.toUpperCase(), images: [], price, unit: 'each', stock: 200, status: 'ACTIVE', ...(costPrice ? { costPrice } : {}) });
  if (res.status !== 201) throw new Error(`product create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id, name: res.body.name };
};
const good = await mk('Good', 200_000, 120_000); // 40% margin
const loss = await mk('Loss', 100_000, 150_000); // -50% margin
const plain = await mk('Plain', 50_000); // no cost price

const email = `e2e-pf-${tag}@example.com`;
const reg = await raw('POST', '/auth/register', { body: { name: `E2E Profit ${tag}`, email, phone: phone(), password: PASSWORD }, headers: { 'user-agent': `e2e-agent-pf-${tag}` } });
if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
const ctoken = reg.body.accessToken;
const customer = (method, path, body, key) => raw(method, path, { token: ctoken, body, headers: key ? { 'Idempotency-Key': key } : undefined });
const address = await customer('POST', '/addresses', { label: 'Home', recipient: 'E2E Profit', phone: '08012345678', line1: '12 Admiralty Way', area: 'Lekki', city: 'Lagos', state: 'Lagos', zoneId: zone.id, isDefault: false });
const placed = await customer('POST', '/orders', { items: [{ productId: good.id, quantity: 2 }, { productId: loss.id, quantity: 1 }, { productId: plain.id, quantity: 1 }], addressId: address.body.id, deliverySlot: 'Today, 4pm - 6pm' }, randomUUID());
assert(placed.status === 201, `order failed: ${placed.status} ${JSON.stringify(placed.body)}`);
assert((await customer('POST', '/payments/simulate', { reference: placed.body.order.paymentReference, outcome: 'SUCCESS' })).status === 200, 'payment failed');

console.log('Warming up routes...');
for (const url of [`${ADMIN}/login`, `${ADMIN}/analytics`, `${ADMIN}/products`, `${ADMIN}/products/${good.id}`]) await fetch(url, { signal: AbortSignal.timeout(180000) }).catch(() => {});

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleErrors = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
currentPage = page;
page.on('pageerror', (e) => consoleErrors.push(`pageerror at ${page.url()}: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`console at ${page.url()}: ${m.text().slice(0, 400)}`);
});
const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});

console.log('\nADMIN');
await step('the API reports the figures to the kobo (sales 5,000, cost 3,900 on the two costed products)', async () => {
  const r = (await admin('GET', '/admin/analytics/profit?days=30')).body;
  assert(r.sales === 500_000 && r.cost === 390_000 && r.profit === 110_000, `unexpected figures: ${JSON.stringify({ s: r.sales, c: r.cost, p: r.profit })}`);
  assert(r.uncostedSales === 50_000 && r.coveragePct === 90.9, `unexpected coverage: ${r.uncostedSales} / ${r.coveragePct}`);
});

await step('sign in as the Super Admin', async () => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(SA_EMAIL);
  await page.getByLabel('Password').fill(SA_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
});

await step('Analytics shows Profit and margin: profit, margin, coverage note and the most profitable product', async () => {
  await page.goto(`${ADMIN}/analytics`);
  await page.getByRole('heading', { name: 'Profit and margin' }).waitFor({ timeout: 30000 });
  const section = page.locator('section[aria-labelledby="profit-h"]');
  await section.getByText('Counts 90.9% of item sales').waitFor({ timeout: 15000 });
  await section.getByText(/₦500 of sales is left out because no cost price was recorded/).waitFor({ timeout: 5000 });
  await section.getByText(/₦1,100/).first().waitFor({ timeout: 5000 });
  await section.getByText('22%').first().waitFor({ timeout: 5000 }); // 110,000 / 500,000
  await section.getByText(good.name).waitFor({ timeout: 5000 });
  assert((await page.getByText('demo data').count()) === 0, 'the stale "demo data" footer is still there');
  await shot('admin-analytics-profit');
});

await step('products sold below cost are called out with the loss', async () => {
  const alert = page.getByRole('alert').filter({ hasText: 'Sold below cost in this period' });
  await alert.waitFor({ timeout: 10000 });
  const text = await alert.innerText();
  assert(text.includes(loss.name) && /lost ₦500 on 1 sold \(-50% margin\)/.test(text), `unexpected text: ${text}`);
  assert(!text.includes(good.name), 'a profitable product is listed as below cost');
});

await step('the 7-day tab loads the same report', async () => {
  await page.getByRole('tab', { name: 'Last 7 days' }).click();
  await page.locator('section[aria-labelledby="profit-h"]').getByText('Counts 90.9% of item sales').waitFor({ timeout: 15000 });
});

await step('the Products list shows a Margin column (green or grey when positive, red below cost, a dash with no cost)', async () => {
  await page.goto(`${ADMIN}/products`);
  await page.getByLabel('Search').fill(`E2E Profit`);
  const row = (p) => page.getByRole('row', { name: new RegExp(p.name) });
  await row(good).getByText('40%').waitFor({ timeout: 20000 });
  await row(loss).getByText('-50%').waitFor({ timeout: 5000 });
  assert(/—/.test(await row(plain).innerText()), 'a product with no cost should show a dash');
  await shot('admin-products-margin');
});

await step('the product form shows profit per unit and margin as you type, and warns below cost', async () => {
  await page.goto(`${ADMIN}/products/${good.id}`);
  await page.getByLabel('Cost price (₦)').waitFor({ timeout: 30000 });
  await page.getByText(/Profit\s+₦800 on each one · margin\s+40%/).waitFor({ timeout: 10000 });
  await page.getByLabel('Cost price (₦)').fill('2500');
  const warn = page.getByRole('alert').filter({ hasText: 'Selling below cost' });
  await warn.waitFor({ timeout: 5000 });
  assert(/you lose ₦500 on each one \(-25% margin\)/.test(await warn.innerText()), `unexpected warning: ${await warn.innerText()}`);
  await shot('admin-product-below-cost');
  await page.getByLabel('Cost price (₦)').fill('');
  await page.getByText('Enter a price and a cost price to see the profit on each sale.').waitFor({ timeout: 5000 });
});

await context.close();

/* ================================== cleanup ================================== */
console.log('\nCleaning up test data');
for (const p of [good, loss, plain]) await admin('PATCH', `/admin/products/${p.id}/status`, { status: 'ARCHIVED' }); // on orders, so they cannot be deleted

/* =================================== report =================================== */
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (consoleErrors.length) {
  console.log(`\nBrowser console/page errors (${consoleErrors.length}):`);
  [...new Set(consoleErrors)].slice(0, 15).forEach((e) => console.log('  - ' + e));
}
process.exit(failed.length ? 1 : 0);
