/**
 * Browser end-to-end tests for product reviews, in a REAL Chrome against the REAL API. Payments use the API's development
 * simulator. Customers get delivered orders through the API; everything about reviewing is done through the screens.
 *
 * Needs running: the API (4000) on a database with the seeded delivery zones (npm run seed:catalogue), a Super Admin
 * (npm run seed:super-admin), the store (3000) and the admin app (3001).
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:reviews
 *
 * Optional: CHROME_PATH, STORE_URL, ADMIN_URL, API_URL, SHOTS (directory for screenshots).
 * It creates a product, a rider, customers and orders. Customers and orders cannot be deleted through the API, so they stay
 * (named "E2E ..."); the product is archived and the rider removed at the end.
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
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of reviews.mjs).');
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
const slug = `e2e-rv-${tag}`;
const product = await (async () => {
  const res = await admin('POST', '/admin/products', { name: `E2E Review ${tag}`, slug, description: 'Created by the reviews browser test.', categoryId, sku: `E2E-RV-${tag}`.toUpperCase(), images: [], price: 200_000, unit: 'each', stock: 200, status: 'ACTIVE' });
  if (res.status !== 201) throw new Error(`product create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id, name: res.body.name };
})();
const rider = (await admin('POST', '/admin/delivery/riders', { name: `E2E Rider ${tag}`, phone: phone(), zoneIds: [zone.id], status: 'AVAILABLE' })).body;

/** Places and pays an order for the product through the API, and delivers it if asked. */
async function order(customer, { deliver }) {
  const address = await customer.call('POST', '/addresses', { label: 'Home', recipient: customer.name, phone: '08012345678', line1: '12 Admiralty Way', area: 'Lekki', city: 'Lagos', state: 'Lagos', zoneId: zone.id, isDefault: false });
  const placed = await customer.call('POST', '/orders', { items: [{ productId: product.id, quantity: 1 }], addressId: address.body.id, deliverySlot: 'Today, 4pm - 6pm' }, randomUUID());
  assert(placed.status === 201, `order failed: ${placed.status} ${JSON.stringify(placed.body)}`);
  assert((await customer.call('POST', '/payments/simulate', { reference: placed.body.order.paymentReference, outcome: 'SUCCESS' })).status === 200, 'payment failed');
  const id = placed.body.order.id;
  if (deliver) {
    for (const s of ['CONFIRMED', 'PROCESSING', 'PACKED']) assert((await admin('POST', `/admin/orders/${id}/status`, { status: s })).status === 200, `could not move to ${s}`);
    assert((await admin('PUT', `/admin/orders/${id}/rider`, { riderId: rider.id })).status === 200, 'could not assign the rider');
    for (const s of ['READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED']) assert((await admin('POST', `/admin/orders/${id}/status`, { status: s })).status === 200, `could not move to ${s}`);
  }
  return { id, number: placed.body.order.number };
}

console.log('Warming up routes...');
for (const url of [`${STORE}/`, `${STORE}/login`, `${STORE}/products/${slug}`, `${STORE}/account/orders`, `${ADMIN}/login`, `${ADMIN}/reviews`]) await fetch(url, { signal: AbortSignal.timeout(180000) }).catch(() => {});

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const consoleErrors = [];
async function newPage(label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: `E2E-Chrome-${label}-${tag}` });
  const page = await context.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror at ${page.url()}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`[${label}] console at ${page.url()}: ${m.text().slice(0, 400)}`);
  });
  currentPage = page;
  return { context, page };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});
async function storeLogin(page, email) {
  await page.goto(`${STORE}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
}
const openReviews = async (page) => {
  await page.goto(`${STORE}/products/${slug}#reviews`);
  await page.getByRole('tab', { name: 'Reviews', selected: true }).waitFor({ timeout: 20000 });
};

const buyer = await newCustomer('buyer', `E2E Buyer ${tag}`);
const outsider = await newCustomer('outsider', `E2E Outsider ${tag}`);
const pendingBuyer = await newCustomer('pending', `E2E Pending ${tag}`);
const buyerOrder = await order(buyer, { deliver: true });
await order(pendingBuyer, { deliver: false }); // paid, not delivered
const author = `E2E ${tag[0].toUpperCase()}.`; // "E2E Buyer xxxxx" is shown as the first name and the LAST word's initial

/* ================================== STORE ================================== */
console.log('\nSTORE');
const { context: guestContext, page: guestPage } = await newPage('guest');
await step('a visitor who is signed out sees the Reviews tab, no reviews, and an invitation to sign in', async () => {
  const page = guestPage;
  await openReviews(page);
  await page.getByText('No reviews yet. Be the first to share what you think.').waitFor({ timeout: 15000 });
  await page.getByRole('link', { name: 'Sign in' }).waitFor({ timeout: 5000 });
  assert((await page.getByRole('radiogroup', { name: 'Your rating' }).count()) === 0, 'a signed-out visitor is offered the review form');
  await shot(page, 'store-reviews-guest');
});

const { context: outsiderContext, page: outsiderPage } = await newPage('outsider');
await step('a customer who has not received the product cannot review it; so can one whose order is still on its way', async () => {
  for (const who of [outsider, pendingBuyer]) {
    await storeLogin(outsiderPage, who.email);
    await openReviews(outsiderPage);
    await outsiderPage.getByText('Reviews come from customers who have received this product.').waitFor({ timeout: 15000 });
    assert((await outsiderPage.getByRole('radiogroup', { name: 'Your rating' }).count()) === 0, 'the review form is offered to someone who has not received the product');
    await outsiderPage.context().clearCookies();
    await outsiderPage.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* ignore */ } });
  }
  await shot(outsiderPage, 'store-reviews-outsider');
});
await outsiderContext.close();

const { context: buyerContext, page: buyerPage } = await newPage('buyer');
await step('a delivered order offers "Rate this item", which opens the Reviews tab with the form', async () => {
  const page = buyerPage;
  await storeLogin(page, buyer.email);
  await page.goto(`${STORE}/account/orders/${buyerOrder.id}`);
  await page.getByRole('heading', { name: `Order ${buyerOrder.number}` }).waitFor({ timeout: 20000 });
  await page.getByRole('link', { name: 'Rate this item' }).click();
  await page.waitForURL((u) => u.pathname === `/products/${slug}`, { timeout: 20000 });
  await page.getByRole('tab', { name: 'Reviews', selected: true }).waitFor({ timeout: 15000 });
  await page.getByRole('radiogroup', { name: 'Your rating' }).waitFor({ timeout: 15000 });
});

await step('a rating is required; a 4-star review with a headline and text is posted and shows at once', async () => {
  const page = buyerPage;
  await page.getByRole('button', { name: 'Post review' }).click();
  await page.getByText('Choose a star rating.').waitFor({ timeout: 5000 });
  assert((await raw('GET', `/products/${product.id}/reviews`)).body.total === 0, 'a review was stored without a rating');
  await page.getByRole('radio', { name: /^4 stars/ }).click();
  await page.getByLabel(/Headline/).fill('Fresh and well packed');
  await page.getByLabel(/Your review/).fill('Arrived on time and exactly as described.');
  await page.getByRole('button', { name: 'Post review' }).click();
  await page.getByText('Thanks for your review').first().waitFor({ timeout: 15000 });
  await page.getByRole('heading', { name: 'Your review' }).waitFor({ timeout: 15000 });
  await page.getByText('Fresh and well packed').first().waitFor({ timeout: 10000 });
  await page.getByText('Verified purchase').first().waitFor({ timeout: 5000 });
  const pub = (await raw('GET', `/products/${product.id}/reviews`)).body;
  assert(pub.total === 1 && pub.summary.average === 4 && pub.items[0].author === author, `public list is wrong: ${JSON.stringify(pub.summary)} ${pub.items[0]?.author}`);
  // the header and the summary follow
  await page.reload();
  await page.getByRole('button', { name: '(1 review)' }).waitFor({ timeout: 15000 });
  await page.getByRole('tab', { name: 'Reviews' }).click();
  await page.getByText('1 review', { exact: true }).waitFor({ timeout: 10000 });
  await shot(page, 'store-reviews-posted');
});

await step('the review can be edited (it then says edited) and the rating follows', async () => {
  const page = buyerPage;
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('radio', { name: /^2 stars/ }).click();
  await page.getByLabel(/Your review/).fill('Went off after two days.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Review updated').first().waitFor({ timeout: 15000 });
  await page.getByText('(edited)').first().waitFor({ timeout: 10000 });
  const pub = (await raw('GET', `/products/${product.id}/reviews`)).body;
  assert(pub.total === 1 && pub.summary.average === 2 && pub.items[0].edited === true, `the edit did not land: ${JSON.stringify(pub.summary)}`);
});

await step('anyone can read it, shown with the buyer\'s first name and initial only', async () => {
  const page = guestPage;
  await openReviews(page);
  await page.reload(); // the page only changed its #hash, so load it afresh as a new visit would
  await page.getByText('Went off after two days.').waitFor({ timeout: 15000 });
  await page.getByText(author, { exact: true }).waitFor({ timeout: 5000 });
  const text = await page.locator('#reviews').innerText();
  assert(!text.includes('Buyer'), 'the buyer\'s full name is shown');
  assert(!text.includes(buyer.email), 'an email is shown');
});

/* ================================== ADMIN ================================== */
console.log('\nADMIN (moderation)');
const { context: adminContext, page: adminPage } = await newPage('admin');
await step('staff sign in and find the review (full name, order number, stars) under Reviews', async () => {
  const page = adminPage;
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(SA_EMAIL);
  await page.getByLabel('Password').fill(SA_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  await page.getByRole('link', { name: 'Reviews' }).first().click();
  await page.waitForURL((u) => u.pathname === '/reviews', { timeout: 15000 });
  await page.getByLabel('Search').fill(product.name);
  const row = page.getByRole('row', { name: new RegExp(product.name) });
  await row.waitFor({ timeout: 15000 });
  assert((await row.innerText()).includes(`E2E Buyer ${tag}`), 'the full customer name is not shown to staff');
  assert((await row.innerText()).includes(buyerOrder.number), 'the order number is not shown');
  await shot(page, 'admin-reviews');
});

await step('hiding a review takes it off the shop and out of the rating; the author is told it is not showing', async () => {
  const page = adminPage;
  const row = page.getByRole('row', { name: new RegExp(product.name) });
  await row.getByRole('button', { name: 'Hide' }).click();
  await page.getByLabel(/Reason/).fill('Test: off topic');
  await page.getByRole('button', { name: 'Hide review' }).click();
  await page.getByText('Review hidden').first().waitFor({ timeout: 15000 });
  await row.getByText('Hidden: Test: off topic').waitFor({ timeout: 10000 });
  const pub = (await raw('GET', `/products/${product.id}/reviews`)).body;
  assert(pub.total === 0 && pub.summary.count === 0, 'the hidden review is still public');
  assert((await raw('GET', `/products/${slug}`)).body.reviewCount === 0, 'the hidden review still counts on the product');
  await openReviews(guestPage);
  await guestPage.reload();
  await guestPage.getByText('No reviews yet. Be the first to share what you think.').waitFor({ timeout: 15000 });
  await buyerPage.reload();
  await buyerPage.getByRole('tab', { name: 'Reviews' }).click();
  await buyerPage.getByText('This review is not showing on the shop at the moment.').waitFor({ timeout: 15000 });
});

await step('showing it again brings it back', async () => {
  const page = adminPage;
  await page.getByRole('row', { name: new RegExp(product.name) }).getByRole('button', { name: 'Show', exact: true }).click();
  await page.getByText('Review shown').first().waitFor({ timeout: 15000 });
  const pub = (await raw('GET', `/products/${product.id}/reviews`)).body;
  assert(pub.total === 1 && pub.summary.average === 2, 'the review did not come back');
});

await step('deleting a review removes it for good; the customer can then write a new one', async () => {
  const page = adminPage;
  await page.getByRole('row', { name: new RegExp(product.name) }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete review' }).click();
  await page.getByText('Review deleted').first().waitFor({ timeout: 15000 });
  assert((await raw('GET', `/products/${product.id}/reviews`)).body.total === 0, 'the review is still there');
  await buyerPage.reload();
  await buyerPage.getByRole('tab', { name: 'Reviews' }).click();
  await buyerPage.getByRole('radiogroup', { name: 'Your rating' }).waitFor({ timeout: 15000 });
  await buyerPage.getByRole('radio', { name: /^5 stars/ }).click();
  await buyerPage.getByRole('button', { name: 'Post review' }).click();
  await buyerPage.getByText('Thanks for your review').first().waitFor({ timeout: 15000 });
  assert((await raw('GET', `/products/${product.id}/reviews`)).body.summary.average === 5, 'the new review did not count');
});

await step('the customer can delete their own review, and the audit log shows the moderation', async () => {
  const page = buyerPage;
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Delete review' }).click();
  await page.getByText('Review deleted').first().waitFor({ timeout: 15000 });
  assert((await raw('GET', `/products/${product.id}/reviews`)).body.total === 0, 'the review is still there');
  const actions = new Set((await admin('GET', '/admin/audit?pageSize=100')).body.items.map((a) => a.action));
  for (const a of ['review.hidden', 'review.shown', 'review.deleted']) assert(actions.has(a), `no audit entry for ${a}`);
});

await guestContext.close();
await buyerContext.close();
await adminContext.close();

/* ================================== cleanup ================================== */
console.log('\nCleaning up test data');
await admin('DELETE', `/admin/delivery/riders/${rider.id}`);
await admin('PATCH', `/admin/products/${product.id}/status`, { status: 'ARCHIVED' }); // on orders, so it cannot be deleted

/* =================================== report =================================== */
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (consoleErrors.length) {
  console.log(`\nBrowser console/page errors (${consoleErrors.length}):`);
  [...new Set(consoleErrors)].slice(0, 15).forEach((e) => console.log('  - ' + e));
}
process.exit(failed.length ? 1 : 0);
