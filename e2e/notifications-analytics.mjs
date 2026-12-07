/**
 * Browser end-to-end tests for Phase 11 (notifications, dashboard, analytics), in a REAL Chrome against the REAL API.
 * Payments use the API's development simulator. Messages are created by the background processing (the outbox), so the
 * test waits for them the way a person would.
 *
 * Needs running: the API (4000) on a database with the seeded catalogue and delivery zones (npm run seed:catalogue),
 * a Super Admin (npm run seed:super-admin), the store (3000) and the admin app (3001).
 * Export EMAIL_PROVIDER=console for the API, so test sign-ups do not try to send real email.
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:notifications
 *
 * Optional: CHROME_PATH, STORE_URL, ADMIN_URL, API_URL, SHOTS (directory for screenshots).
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
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of notifications-analytics.mjs).');
  process.exit(2);
}
if (!CHROME) {
  console.error('No Chrome/Edge found. Set CHROME_PATH.');
  process.exit(2);
}
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const tag = Math.random().toString(36).slice(2, 7);
const PASSWORD = 'Passw0rd!e2e';
const phone = () => `080${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;

async function raw(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${API}/api/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}
const adminLogin = await raw('POST', '/admin/auth/login', { body: { email: SA_EMAIL, password: SA_PASSWORD } });
if (adminLogin.status !== 200) throw new Error(`API admin login failed: ${adminLogin.status}`);
const admin = (method, path, body, headers) => raw(method, path, { token: adminLogin.body.accessToken, body, headers });

const email = `e2e-notify-${tag}@example.com`;
const reg = await raw('POST', '/auth/register', { body: { name: `E2E Notify ${tag}`, email, phone: phone(), password: PASSWORD }, headers: { 'user-agent': `e2e-agent-notify-${tag}` } });
if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
const me = { id: reg.body.user.id, name: `E2E Notify ${tag}`, token: reg.body.accessToken };
const mine = (method, path, body, key) => raw(method, path, { token: me.token, body, headers: key ? { 'Idempotency-Key': key } : undefined });

const zone = (await raw('GET', '/delivery-zones')).body[0];
const categoryId = (await raw('GET', '/categories')).body.find((c) => !c.parentId)?.id;
const productRes = await admin('POST', '/admin/products', { name: `E2E Notify Item ${tag}`, slug: `e2e-notify-${tag}`, description: 'Created by the notifications browser test.', categoryId, sku: `E2E-NT-${tag}`.toUpperCase(), images: [], price: 300_000, unit: 'each', stock: 50, status: 'ACTIVE' });
assert(productRes.status === 201, `product create failed: ${productRes.status}`);
const product = { id: productRes.body.id, name: productRes.body.name };
const riderRes = await admin('POST', '/admin/delivery/riders', { name: `E2E Notify Rider ${tag}`, phone: phone(), zoneIds: [zone.id], status: 'AVAILABLE' });
assert(riderRes.status === 201, `rider create failed: ${riderRes.status}`);

async function warmUp() {
  const targets = [...['/login', '/account', '/account/notifications'].map((p) => STORE + p), ...['/login', '/', '/analytics', '/notifications'].map((p) => ADMIN + p)];
  for (const url of targets) await fetch(url, { signal: AbortSignal.timeout(180000) }).catch(() => {});
}
console.log('Warming up routes...');
await warmUp();

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleErrors = [];
async function newPage(label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror at ${page.url()}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`[${label}] console at ${page.url()}: ${m.text().slice(0, 300)}`);
  });
  currentPage = page;
  return { context, page };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});

/* ================================ STORE ================================ */
console.log('\nSTORE (a real customer: notifications and preferences)');
const { context: storeContext, page: storePage } = await newPage('store');
const state = { order: undefined };
{
  const page = storePage;
  await step('an order that moves along tells the customer, in the notification centre', async () => {
    const addr = await mine('POST', '/addresses', { label: 'Home', recipient: me.name, phone: '08012345678', line1: '12 Admiralty Way', area: 'Lekki', city: 'Lagos', state: 'Lagos', zoneId: zone.id, isDefault: false });
    const placed = await mine('POST', '/orders', { items: [{ productId: product.id, quantity: 2 }], addressId: addr.body.id, deliverySlot: 'Today, 4pm - 6pm' }, randomUUID());
    assert(placed.status === 201, `order failed: ${placed.status}`);
    state.order = placed.body.order;
    assert((await mine('POST', '/payments/simulate', { reference: state.order.paymentReference, outcome: 'SUCCESS' })).status === 200, 'payment failed');
    for (const s of ['CONFIRMED', 'PROCESSING', 'PACKED']) assert((await admin('POST', `/admin/orders/${state.order.id}/status`, { status: s })).status === 200, `move to ${s}`);
    assert((await admin('PUT', `/admin/orders/${state.order.id}/rider`, { riderId: riderRes.body.id })).status === 200, 'assign rider');
    for (const s of ['READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED']) assert((await admin('POST', `/admin/orders/${state.order.id}/status`, { status: s })).status === 200, `move to ${s}`);
    await until(async () => (await mine('GET', '/notifications')).body.some((n) => n.title === 'You earned 60 points'), 'the points message');
    await page.goto(`${STORE}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
    await page.goto(`${STORE}/account/notifications`);
    for (const text of ['Payment received', 'Out for delivery', 'Order delivered', 'You earned 60 points']) await page.getByText(text, { exact: true }).first().waitFor({ timeout: 20000 });
    await page.getByText(/is on the way with order/).first().waitFor({ timeout: 5000 });
    await page.getByText(/\d+ unread/).first().waitFor({ timeout: 5000 });
    await shot(page, 'store-notifications');
  });

  await step('marking everything read empties the unread count', async () => {
    await page.getByRole('button', { name: /Mark all read/i }).click();
    await page.getByText('You’re all caught up').waitFor({ timeout: 15000 });
    const list = (await mine('GET', '/notifications')).body;
    assert(list.length > 0 && list.every((n) => n.read), 'the server still has unread notifications');
    await page.reload();
    await page.getByText('You’re all caught up').waitFor({ timeout: 20000 }); // it stuck: not just a screen change
  });

  await step('preferences are saved on the server, and push and SMS are honest about doing nothing', async () => {
    await page.getByText('Not available yet (this switch has no effect today)').first().waitFor({ timeout: 10000 });
    const email = page.getByRole('switch', { name: 'Email' });
    assert((await email.getAttribute('aria-checked')) === 'true', 'email should start on');
    await email.click();
    await until(async () => (await mine('GET', '/notifications/preferences')).body.email === false, 'the preference to be saved');
    await page.reload();
    await page.getByRole('switch', { name: 'Email' }).waitFor({ timeout: 20000 });
    assert((await page.getByRole('switch', { name: 'Email' }).getAttribute('aria-checked')) === 'false', 'the preference did not persist');
    await page.getByRole('switch', { name: 'Email' }).click(); // back on for the broadcast below
    await until(async () => (await mine('GET', '/notifications/preferences')).body.email === true, 'email back on');
  });
}

/* ================================ ADMIN ================================ */
console.log('\nADMIN (Super Admin: broadcasts, dashboard, analytics)');
const { context: adminContext, page: adminPage } = await newPage('admin');
{
  const page = adminPage;
  await step('sign in', async () => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email').fill(SA_EMAIL);
    await page.getByLabel('Password').fill(SA_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  });

  await step('a broadcast reaches real customers: SMS and push are not offered, the count is real, the customer sees it', async () => {
    await page.goto(`${ADMIN}/notifications`);
    const channel = page.getByLabel('Channel');
    await channel.waitFor({ timeout: 20000 });
    for (const bad of ['Push', 'SMS']) assert(await channel.locator('option', { hasText: bad }).isDisabled(), `${bad} should be disabled`);
    await page.getByText(/Reaches \d[\d,]* customers right now/).waitFor({ timeout: 15000 });
    const estimate = (await admin('GET', '/admin/notifications/audience-estimate?audience=ALL&channel=IN_APP')).body.recipients;
    await page.getByText(`Reaches ${estimate.toLocaleString('en-NG')} customers right now`).waitFor({ timeout: 10000 });
    const title = `E2E Sale ${tag}`;
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Message').fill('Fresh deals all weekend, only on the e2e test.');
    await page.getByRole('button', { name: 'Send now' }).click();
    await page.getByText(/Sent to \d[\d,]* customers/).first().waitFor({ timeout: 30000 });
    await until(async () => (await mine('GET', '/notifications')).body.some((n) => n.title === title && n.kind === 'PROMO'), 'the customer to have it');
    await page.getByRole('cell', { name: title }).first().waitFor({ timeout: 15000 }).catch(() => page.getByText(title).first().waitFor({ timeout: 15000 }));
    await shot(page, 'admin-notifications');
    // and in the store
    currentPage = storePage;
    await storePage.goto(`${STORE}/account/notifications`);
    await storePage.getByText(title, { exact: true }).first().waitFor({ timeout: 20000 });
    currentPage = page;
  });

  await step('a message can be scheduled for later and waits in the history until then', async () => {
    const title = `E2E Later ${tag}`;
    await page.goto(`${ADMIN}/notifications`);
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Message').fill('This one is for tomorrow.');
    await page.getByLabel('Send', { exact: true }).selectOption('LATER');
    const tomorrow = new Date(Date.now() + 86_400_000);
    const pad = (n) => String(n).padStart(2, '0');
    await page.getByLabel('Send at').fill(`${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T10:00`);
    await page.getByRole('button', { name: 'Schedule' }).click();
    await page.getByText('Notification scheduled').first().waitFor({ timeout: 15000 });
    const row = (await admin('GET', '/admin/notifications')).body.find((n) => n.title === title);
    assert(row && row.status === 'SCHEDULED' && row.recipients === 0, 'the scheduled message is not waiting');
    assert(!(await mine('GET', '/notifications')).body.some((n) => n.title === title), 'it went out early');
  });

  await step('the dashboard shows the real sales, orders and customers', async () => {
    const s = (await admin('GET', '/admin/dashboard/summary')).body;
    assert(s.totalSales >= 600_000 && s.completedOrders >= 1, `summary looks empty: ${JSON.stringify(s)}`);
    await page.goto(`${ADMIN}/`);
    await page.getByText(naira(s.totalSales), { exact: true }).first().waitFor({ timeout: 20000 });
    await page.getByText(s.totalCustomers.toLocaleString('en-NG'), { exact: true }).first().waitFor({ timeout: 10000 });
    await shot(page, 'admin-dashboard');
  });

  await step('analytics shows the order just delivered in revenue, top products and its zone, matching the API', async () => {
    const a = (await admin('GET', '/admin/analytics?days=7')).body;
    const sold = a.topProducts.find((p) => p.label === product.name);
    assert(sold && sold.revenue === 600_000 && sold.units === 2, `the e2e product is not ranked correctly: ${JSON.stringify(sold)}`);
    assert(a.byZone.some((z) => z.label === zone.name), 'the zone is missing');
    assert(a.series.reduce((t, p) => t + p.revenue, 0) === a.revenue, 'the daily series does not add up to the revenue');
    await page.goto(`${ADMIN}/analytics`);
    await page.getByText(product.name).first().waitFor({ timeout: 20000 });
    await page.getByText(naira(a.revenue), { exact: true }).first().waitFor({ timeout: 10000 });
    await shot(page, 'admin-analytics');
  });
}
await storeContext.close();
await adminContext.close();

console.log('\nCleaning up test data');
await admin('DELETE', `/admin/delivery/riders/${riderRes.body.id}`);
await admin('PATCH', `/admin/products/${product.id}/status`, { status: 'ARCHIVED' });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (consoleErrors.length) {
  console.log(`\nBrowser console/page errors (${consoleErrors.length}):`);
  [...new Set(consoleErrors)].slice(0, 15).forEach((e) => console.log('  - ' + e));
}
process.exit(failed.length ? 1 : 0);
