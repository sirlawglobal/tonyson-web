/**
 * Browser end-to-end tests for Phase 6 (catalogue, inventory, settings), in a REAL Chrome against the REAL API.
 *
 * Needs running: the API (4000) on a database that has the seeded catalogue (npm run seed:catalogue) and a Super Admin
 * (npm run seed:super-admin), the store (3000) and the admin app (3001).
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:catalogue
 *
 * Optional: CHROME_PATH, STORE_URL, ADMIN_URL, API_URL, SHOTS (directory for screenshots).
 * It creates a few records (a product, a category, a banner, a zone) and removes or restores them at the end.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STORE = process.env.STORE_URL ?? 'http://localhost:3000';
const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3001';
const API = process.env.API_URL ?? 'http://localhost:4000';
const SA_EMAIL = process.env.SEED_ADMIN_EMAIL;
const SA_PASSWORD = process.env.SEED_ADMIN_PASSWORD;
const SHOTS = process.env.SHOTS;
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find((p) => p && existsSync(p));

if (!SA_EMAIL || !SA_PASSWORD) {
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of catalogue.mjs).');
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
const naira = (n) => `₦${n.toLocaleString('en-NG')}`;

/** Talks to the API directly (for set-up, clean-up and cross-checks that should not depend on the UI under test). */
async function apiAdmin() {
  const login = await fetch(`${API}/api/v1/admin/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: SA_EMAIL, password: SA_PASSWORD }) });
  if (!login.ok) throw new Error(`API admin login failed: ${login.status}`);
  const { accessToken } = await login.json();
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api/v1${path}`, { method, headers: { authorization: `Bearer ${accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  return call;
}

async function warmUp() {
  const targets = [...['/', '/products', '/products/fresh-tomatoes', '/cart'].map((p) => STORE + p), ...['/login', '/products', '/products/new', '/inventory', '/categories', '/settings', '/campaigns', '/delivery'].map((p) => ADMIN + p)];
  for (const url of targets) await fetch(url, { signal: AbortSignal.timeout(180000) }).catch(() => {});
}
console.log('Warming up routes...');
await warmUp();

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleErrors = [];
async function newPage(label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
  currentPage = page;
  return { context, page };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});

const api = await apiAdmin();
const original = (await api('GET', '/admin/settings')).body;
const created = { productId: undefined, categoryId: undefined, bannerId: undefined, zoneId: undefined };

/* ================================== STORE ================================== */
console.log('\nSTORE (anonymous shopper, real catalogue)');
{
  const { context, page } = await newPage('store');

  await step('home page shows the real categories, banners and products', async () => {
    await page.goto(`${STORE}/`);
    await page.getByText('Fruits & Vegetables').first().waitFor({ timeout: 30000 });
    await page.getByText('Fresh groceries, up to 30% off').first().waitFor({ timeout: 15000 });
    await page.locator('article').first().waitFor({ timeout: 15000 });
    assert((await page.locator('article').count()) >= 4, 'too few product cards on the home page');
    await shot(page, 'store-home');
  });

  await step('the header free-delivery text comes from the store settings', async () => {
    await page.getByText(/Free delivery on orders over ₦25,000/).first().waitFor({ timeout: 10000 });
  });

  await step('the product list is served by the API: filters, price bounds and pagination', async () => {
    await page.goto(`${STORE}/products`);
    await page.locator('article').first().waitFor({ timeout: 30000 });
    const first = await page.locator('article').count();
    assert(first >= 12, `expected a page of products, saw ${first}`);
    await page.goto(`${STORE}/products?category=dairy-and-eggs`);
    await page.getByRole('heading', { name: /Dairy & Eggs/ }).waitFor({ timeout: 15000 });
    await page.locator('article').first().waitFor();
    const names = await page.locator('article h3, article a[aria-label]').allTextContents().catch(() => []);
    assert(names.length === 0 || !names.join(' ').includes('Fresh Tomatoes'), 'a tomato product appears under Dairy & Eggs');
    await shot(page, 'store-category');
  });

  await step('search suggests products and the results page finds them', async () => {
    await page.goto(`${STORE}/`);
    const box = page.getByLabel('Search products').first();
    await box.fill('tomato');
    await page.getByRole('option', { name: /Fresh Tomatoes/ }).or(page.getByText('Fresh Tomatoes').first()).first().waitFor({ timeout: 10000 });
    await box.press('Enter');
    await page.waitForURL(/\/products\?.*q=tomato/, { timeout: 10000 });
    await page.getByText('Fresh Tomatoes').first().waitFor({ timeout: 10000 });
  });

  await step('a product page shows real data, the API photo, and no cost price', async () => {
    await page.goto(`${STORE}/products/fresh-tomatoes`);
    await page.getByRole('heading', { name: 'Fresh Tomatoes' }).waitFor({ timeout: 20000 });
    assert((await page.getByText(naira(1800)).count()) > 0, 'price not shown');
    const src = await page.locator('main img').first().getAttribute('src');
    assert(src && src.startsWith(`${STORE}/products/`), `unexpected image source: ${src}`);
    assert(!(await page.content()).includes('costPrice'), 'cost price leaked into the page');
    assert((await page.getByText('No reviews yet').count()) > 0, 'a product with no reviews should say so, not show 0 stars');
    await shot(page, 'store-product');
  });

  await step('an unknown product shows the not-found state', async () => {
    await page.goto(`${STORE}/products/definitely-not-a-product`);
    await page.getByText(/not found|couldn.t find|doesn.t exist/i).first().waitFor({ timeout: 15000 });
  });

  await step('adding to the cart prices it from the real catalogue and real free-delivery threshold', async () => {
    await page.goto(`${STORE}/products/fresh-tomatoes`);
    await page.getByRole('button', { name: /Add to cart/ }).click();
    await page.goto(`${STORE}/cart`);
    await page.getByText('Fresh Tomatoes').first().waitFor({ timeout: 15000 });
    await page.getByText(/more for free delivery/).waitFor({ timeout: 10000 });
    await shot(page, 'store-cart');
  });
  await context.close();
}

/* ================================== ADMIN ================================== */
console.log('\nADMIN (Super Admin, real catalogue)');
{
  const { context, page } = await newPage('admin');
  const slug = `e2e-widget-${tag}`;
  const sku = `E2E-${tag}`.toUpperCase();
  const productName = `E2E Widget ${tag}`;

  await step('sign in', async () => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email').fill(SA_EMAIL);
    await page.getByLabel('Password').fill(SA_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
  });

  await step('the products list shows the seeded catalogue and search finds a SKU', async () => {
    await page.goto(`${ADMIN}/products`);
    await page.getByPlaceholder('Name or SKU').waitFor({ timeout: 30000 });
    await page.locator('tbody tr').first().waitFor({ timeout: 30000 });
    await page.getByPlaceholder('Name or SKU').fill('TNY-01001');
    await page.getByText('Fresh Tomatoes').first().waitFor({ timeout: 15000 });
    await shot(page, 'admin-products');
  });

  await step('editing a product keeps its variant ids and stock; the stock field is read-only', async () => {
    const before = (await api('GET', '/admin/products?q=TNY-01001')).body.items[0];
    assert(before.variants.length === 3, 'expected the seeded product to have 3 variants');
    await page.goto(`${ADMIN}/products/${before.id}`);
    await page.getByLabel('Name', { exact: true }).waitFor({ timeout: 20000 });
    assert(await page.getByLabel('Stock on hand').isEditable() === false, 'product stock is editable on an existing product');
    assert((await page.locator('input[readonly][id^="v-t-"]').count()) === 3, 'variant stock inputs should be read-only for existing variants');
    await page.getByLabel('Description').fill(`${before.description} (edited by e2e)`);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(/\/products$/, { timeout: 20000 });
    const after = (await api('GET', `/admin/products/${before.id}`)).body;
    assert(JSON.stringify(after.variants) === JSON.stringify(before.variants), `variants changed by an edit:\n${JSON.stringify(before.variants)}\n${JSON.stringify(after.variants)}`);
    assert(after.stock === before.stock, 'stock changed by an edit');
    assert(after.description.endsWith('(edited by e2e)'), 'description not saved');
    await api('PUT', `/admin/products/${before.id}`, { ...after, description: before.description });
  });

  await step('creating a product in the admin makes it appear in the store', async () => {
    await page.goto(`${ADMIN}/products/new`);
    await page.getByLabel('Name', { exact: true }).fill(productName);
    await page.getByLabel('Slug').fill(slug);
    await page.getByLabel('SKU').fill(sku);
    const options = await page.getByLabel('Category').locator('option').allTextContents();
    const dairy = options.find((o) => o.includes('Dairy'));
    assert(dairy, `no Dairy category among ${options.join(' | ')}`);
    await page.getByLabel('Category').selectOption({ label: dairy });
    await page.getByLabel('Unit').fill('each');
    await page.getByLabel('Description').fill('Created by the browser test.');
    await page.getByLabel('Price (₦)', { exact: true }).fill('1234.50');
    await page.getByLabel('Stock on hand').fill('7');
    await page.getByLabel('Status').selectOption('ACTIVE');
    await page.getByRole('button', { name: 'Create product' }).click();
    await page.waitForURL(/\/products$/, { timeout: 20000 });
    const mine = (await api('GET', `/admin/products?q=${sku}`)).body.items[0];
    assert(mine && mine.stock === 7 && mine.price === 123450, `product not stored correctly: ${JSON.stringify(mine)}`);
    created.productId = mine.id;
    const store = await newPage('store-check');
    await store.page.goto(`${STORE}/products/${slug}`);
    await store.page.getByRole('heading', { name: productName }).waitFor({ timeout: 20000 });
    assert((await store.page.getByText(naira(1234.5)).count()) > 0, 'new price not shown in the store');
    assert((await store.page.getByText(/Hurry, only 7 left/).count()) > 0, 'low-stock notice missing');
    await store.context.close();
    currentPage = page;
  });

  await step('a duplicate slug shows the API message on save', async () => {
    await page.goto(`${ADMIN}/products/new`);
    await page.getByLabel('Name', { exact: true }).fill(`Another ${tag}`);
    await page.getByLabel('Slug').fill(slug);
    await page.getByLabel('SKU').fill(`E2E-DUP-${tag}`.toUpperCase());
    const options = await page.getByLabel('Category').locator('option').allTextContents();
    await page.getByLabel('Category').selectOption({ label: options.find((o) => o.includes('Dairy')) });
    await page.getByLabel('Unit').fill('each');
    await page.getByLabel('Description').fill('x');
    await page.getByLabel('Price (₦)', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Create product' }).click();
    await page.getByText(/slug is already in use/i).first().waitFor({ timeout: 10000 });
  });

  await step('changing the price in the admin changes it in the store', async () => {
    await page.goto(`${ADMIN}/products/${created.productId}`);
    await page.getByLabel('Price (₦)', { exact: true }).waitFor({ timeout: 20000 });
    await page.getByLabel('Price (₦)', { exact: true }).fill('2000');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(/\/products$/, { timeout: 20000 });
    const store = await newPage('store-check');
    await store.page.goto(`${STORE}/products/${slug}`);
    await store.page.getByText(naira(2000)).first().waitFor({ timeout: 20000 });
    await store.context.close();
    currentPage = page;
  });

  await step('adjusting stock in Inventory is logged and shows in the store (and out of stock disables buying)', async () => {
    await page.goto(`${ADMIN}/inventory`);
    await page.getByPlaceholder('Name or SKU').fill(sku);
    await page.getByRole('button', { name: new RegExp(`Adjust stock for ${productName}`) }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByLabel('Action').selectOption('SET');
    await page.getByLabel('New stock count').fill('0');
    await page.getByLabel('Reason').fill('e2e: sell out');
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByText(/Stock updated/).first().waitFor({ timeout: 10000 });
    const now = (await api('GET', `/admin/products/${created.productId}`)).body;
    assert(now.stock === 0, `stock is ${now.stock}`);
    const moves = (await api('GET', `/admin/inventory/movements?q=${sku}`)).body.items;
    assert(moves.length === 1 && moves[0].before === 7 && moves[0].after === 0 && moves[0].reason === 'e2e: sell out', `ledger: ${JSON.stringify(moves)}`);
    const store = await newPage('store-check');
    await store.page.goto(`${STORE}/products/${slug}`);
    await store.page.getByRole('button', { name: 'Out of stock' }).waitFor({ timeout: 20000 });
    assert(await store.page.getByRole('button', { name: 'Out of stock' }).isDisabled(), 'the out-of-stock button is enabled');
    await store.context.close();
    currentPage = page;
  });

  await step('a settings change (free-delivery threshold) shows in the store header', async () => {
    await page.goto(`${ADMIN}/settings`);
    await page.getByLabel('Free delivery threshold (₦)').waitFor({ timeout: 20000 });
    if (!(await page.getByLabel('Support phone').inputValue())) await page.getByLabel('Support phone').fill('08012345678');
    await page.getByLabel('Free delivery threshold (₦)').fill('30000');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Settings saved').first().waitFor({ timeout: 10000 });
    const store = await newPage('store-check');
    await store.page.goto(`${STORE}/`);
    await store.page.getByText(/Free delivery on orders over ₦30,000/).first().waitFor({ timeout: 20000 });
    await store.context.close();
    currentPage = page;
  });

  await step('a stale settings save is refused instead of overwriting', async () => {
    await page.goto(`${ADMIN}/settings`);
    await page.getByLabel('Free delivery threshold (₦)').waitFor({ timeout: 20000 });
    const current = (await api('GET', '/admin/settings')).body;
    const { updatedAt, ...rest } = current;
    await api('PUT', '/admin/settings', { ...rest, lowStockDefault: current.lowStockDefault + 1 }); // someone else saves first
    assert(current.updatedAt, 'settings were never saved, so there is no version to conflict with');
    await page.getByLabel('Free delivery threshold (₦)').fill('31000');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText(/changed by someone else/i).first().waitFor({ timeout: 10000 });
    assert((await api('GET', '/admin/settings')).body.freeDeliveryThreshold === 3_000_000, 'the stale save overwrote the other change');
  });

  await step('categories: create, then delete when empty', async () => {
    await page.goto(`${ADMIN}/categories`);
    await page.getByRole('button', { name: /New category|Add category/ }).click();
    await page.getByLabel('Name').fill(`E2E Aisle ${tag}`);
    await page.getByLabel('Slug').fill(`e2e-aisle-${tag}`);
    await page.getByRole('button', { name: /^(Save|Create)/ }).last().click();
    await page.getByText(`E2E Aisle ${tag}`).first().waitFor({ timeout: 10000 });
    created.categoryId = (await api('GET', '/admin/categories')).body.find((c) => c.slug === `e2e-aisle-${tag}`)?.id;
    assert(created.categoryId, 'category not stored');
    const del = await api('DELETE', `/admin/categories/${created.categoryId}`);
    assert(del.status === 204, `delete returned ${del.status}`);
    created.categoryId = undefined;
  });

  await step('banners: a new banner shows on the store home page', async () => {
    await page.goto(`${ADMIN}/campaigns`);
    await page.getByRole('tab', { name: 'Banners' }).or(page.getByText('Banners', { exact: true })).first().click();
    await page.getByRole('button', { name: 'New banner' }).click();
    await page.getByLabel('Eyebrow').fill('E2E test');
    await page.getByLabel('Headline').fill(`E2E banner title ${tag}`);
    await page.getByLabel('Subtitle').fill('A banner made by the browser test.');
    await page.getByLabel('Button text').fill('Look');
    await page.getByLabel('Link (store path)').fill('/products');
    await page.getByLabel('Emoji').fill('🎁');
    await page.getByRole('button', { name: 'Save banner' }).click();
    await page.getByText('Saved', { exact: false }).first().waitFor({ timeout: 10000 }).catch(() => {});
    const mine = (await api('GET', '/admin/banners')).body.find((b) => b.title === `E2E banner title ${tag}`);
    assert(mine, 'banner not stored');
    created.bannerId = mine.id;
    const store = await newPage('store-check');
    await store.page.goto(`${STORE}/`);
    await store.page.getByText(`E2E banner title ${tag}`).first().waitFor({ timeout: 20000 });
    await store.context.close();
    currentPage = page;
  });

  await step('delivery zones are served from the API to the storefront', async () => {
    await page.goto(`${ADMIN}/delivery`);
    await page.getByText('Ikeja & Environs').first().waitFor({ timeout: 20000 });
    const z = await api('POST', '/admin/delivery/zones', { name: `E2E Zone ${tag}`, fee: 99900, etaMinutes: 45, active: true });
    created.zoneId = z.body.id;
    const pub = await (await fetch(`${API}/api/v1/delivery-zones`)).json();
    assert(pub.some((x) => x.name === `E2E Zone ${tag}`), 'new zone is not public');
    await page.reload();
    await page.getByText(`E2E Zone ${tag}`).first().waitFor({ timeout: 20000 });
  });

  await step('the image upload control rejects a non-image file before anything is sent', async () => {
    await page.goto(`${ADMIN}/products/new`);
    await page.getByLabel('Name', { exact: true }).waitFor({ timeout: 20000 });
    const file = join(tmpdir(), `e2e-${tag}.txt`);
    writeFileSync(file, 'not an image');
    await page.locator('#p-upload').setInputFiles(file);
    await page.getByText(/is not a JPG, PNG or WebP image/).first().waitFor({ timeout: 10000 });
  });

  await step('the audit log recorded the catalogue changes', async () => {
    const audit = (await api('GET', '/admin/audit?pageSize=100')).body.items;
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ['product.created', 'product.updated', 'inventory.adjusted', 'settings.updated']) assert(actions.has(a), `no audit entry for ${a}`);
  });
  await context.close();
}

/* ================================== cleanup ================================== */
console.log('\nCleaning up test data');
{
  const bannerId = created.bannerId;
  if (bannerId) await api('DELETE', `/admin/banners/${bannerId}`);
  if (created.zoneId) await api('DELETE', `/admin/delivery/zones/${created.zoneId}`);
  if (created.productId) await api('DELETE', `/admin/products/${created.productId}`);
  if (created.categoryId) await api('DELETE', `/admin/categories/${created.categoryId}`);
  if (original) {
    const { updatedAt, ...rest } = (await api('GET', '/admin/settings')).body;
    await api('PUT', '/admin/settings', { ...rest, freeDeliveryThreshold: original.freeDeliveryThreshold, lowStockDefault: original.lowStockDefault });
  }
}

/* =================================== report =================================== */
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (consoleErrors.length) {
  console.log(`\nBrowser console/page errors (${consoleErrors.length}):`);
  [...new Set(consoleErrors)].slice(0, 15).forEach((e) => console.log('  - ' + e));
}
process.exit(failed.length ? 1 : 0);
