/**
 * Browser end-to-end tests for Phase 10 (delivery and riders, rewards, referrals, campaigns), in a REAL Chrome against
 * the REAL API. Payments use the API's development simulator (PAYMENT_SIMULATOR is on by default outside production).
 * Points are credited by the background processing (the outbox), so the test waits for them the way a person would.
 *
 * Needs running: the API (4000) on a database with the seeded catalogue and delivery zones (npm run seed:catalogue),
 * a Super Admin (npm run seed:super-admin), the store (3000) and the admin app (3001).
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:delivery
 *
 * Optional: CHROME_PATH, STORE_URL, ADMIN_URL, API_URL, SHOTS (directory for screenshots).
 * It creates a product, riders, customers, orders and a campaign. Customers and orders cannot be deleted through the API,
 * so they stay (named "E2E ..."); the product is archived, riders and the campaign are removed at the end.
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
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of delivery-rewards.mjs).');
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits until fn() returns something truthy (points are credited by background processing a moment after delivery). */
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const tag = Math.random().toString(36).slice(2, 7);
const PASSWORD = 'Passw0rd!e2e';
/** How the store shows a friend to the referrer: first name and the last name's initial. */
const shortName = (n) => {
  const [first, ...rest] = n.trim().split(/\s+/);
  const last = rest[rest.length - 1];
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
};
const phone = () => `080${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

async function raw(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${API}/api/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}
const adminLogin = await raw('POST', '/admin/auth/login', { body: { email: SA_EMAIL, password: SA_PASSWORD } });
if (adminLogin.status !== 200) throw new Error(`API admin login failed: ${adminLogin.status}`);
const admin = (method, path, body, headers) => raw(method, path, { token: adminLogin.body.accessToken, body, headers });

/** A customer account made through the API. Each gets its own browser identity (User-Agent), as real people have. */
async function newCustomer(label, { referralCode } = {}) {
  const email = `e2e-${label}-${tag}@example.com`;
  const name = `E2E ${label} ${tag}`;
  const reg = await raw('POST', '/auth/register', { body: { name, email, phone: phone(), password: PASSWORD, ...(referralCode ? { referralCode } : {}) }, headers: { 'user-agent': `e2e-agent-${label}-${tag}` } });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  return customerHandle(email, name, reg.body.user.id, reg.body.accessToken, reg.body.user.referralCode);
}
function customerHandle(email, name, id, firstToken, referralCode) {
  let token = firstToken;
  return {
    email, name, id, referralCode,
    call: async (method, path, body, key) => {
      let r = await raw(method, path, { token, body, headers: key ? { 'Idempotency-Key': key } : undefined });
      if (r.status === 401) {
        const again = await raw('POST', '/auth/login', { body: { email, password: PASSWORD } });
        token = again.body.accessToken;
        r = await raw(method, path, { token, body, headers: key ? { 'Idempotency-Key': key } : undefined });
      }
      return r;
    },
  };
}
async function loginHandle(email, name) {
  const res = await raw('POST', '/auth/login', { body: { email, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return customerHandle(email, name, res.body.user.id, res.body.accessToken, res.body.user.referralCode);
}

const zones = (await raw('GET', '/delivery-zones')).body;
if (!zones?.length) throw new Error('No delivery zones: run npm run seed:catalogue first.');
const zone = zones[0];
const categoryId = (await raw('GET', '/categories')).body.find((c) => !c.parentId)?.id;
const product = await (async () => {
  const slug = `e2e-dr-${tag}`;
  const res = await admin('POST', '/admin/products', { name: `E2E Delivery ${tag}`, slug, description: 'Created by the delivery and rewards browser test.', categoryId, sku: `E2E-DR-${tag}`.toUpperCase(), images: [], price: 200_000, unit: 'each', stock: 200, status: 'ACTIVE' });
  if (res.status !== 201) throw new Error(`product create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id, name: res.body.name };
})();

async function addAddress(customer) {
  const res = await customer.call('POST', '/addresses', { label: 'Home', recipient: customer.name, phone: '08012345678', line1: '12 Admiralty Way', area: 'Lekki', city: 'Lagos', state: 'Lagos', zoneId: zone.id, isDefault: false });
  if (res.status !== 201) throw new Error(`address create failed: ${res.status}`);
  return res.body.id;
}
/** Places and pays an order of `qty` items (₦2,000 each), through the API. */
async function paidOrder(customer, qty) {
  const addressId = await addAddress(customer);
  const placed = await customer.call('POST', '/orders', { items: [{ productId: product.id, quantity: qty }], addressId, deliverySlot: 'Today, 4pm - 6pm' }, randomUUID());
  if (placed.status !== 201) throw new Error(`order failed: ${placed.status} ${JSON.stringify(placed.body)}`);
  const pay = await customer.call('POST', '/payments/simulate', { reference: placed.body.order.paymentReference, outcome: 'SUCCESS' });
  if (pay.status !== 200) throw new Error(`payment failed: ${pay.status}`);
  return { id: placed.body.order.id, number: placed.body.order.number, reference: placed.body.order.paymentReference };
}
/** Moves a paid order all the way to DELIVERED through the API (the UI path is exercised separately). */
async function deliverViaApi(orderId, riderId) {
  for (const s of ['CONFIRMED', 'PROCESSING', 'PACKED']) assert((await admin('POST', `/admin/orders/${orderId}/status`, { status: s })).status === 200, `could not move to ${s}`);
  assert((await admin('PUT', `/admin/orders/${orderId}/rider`, { riderId })).status === 200, 'could not assign the rider');
  for (const s of ['READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED']) assert((await admin('POST', `/admin/orders/${orderId}/status`, { status: s })).status === 200, `could not move to ${s}`);
}
const rewardsOf = async (customer) => (await customer.call('GET', '/rewards/me')).body;
const ridersList = async () => (await admin('GET', '/admin/delivery/riders')).body;

async function warmUp() {
  const targets = [...['/', '/login', '/register', '/account/rewards', '/account/referrals', '/account'].map((p) => STORE + p), ...['/login', '/orders', '/delivery', '/rewards', '/campaigns'].map((p) => ADMIN + p)];
  for (const url of targets) await fetch(url, { signal: AbortSignal.timeout(180000) }).catch(() => {});
}
console.log('Warming up routes...');
await warmUp();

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

/* ------------------------------ test data ------------------------------ */
const created = { riders: [], campaigns: [] };
const referrer = await newCustomer('referrer');
const shopper = await newCustomer('shopper');
const standby = await (async () => {
  const r = await admin('POST', '/admin/delivery/riders', { name: `E2E Standby ${tag}`, phone: phone(), zoneIds: [zone.id], status: 'AVAILABLE' });
  assert(r.status === 201, `rider create failed: ${r.status} ${JSON.stringify(r.body)}`);
  created.riders.push(r.body.id);
  return r.body;
})();
const uiRiderName = `E2E UI Rider ${tag}`;
const state = { shopperOrder: undefined, friend: undefined, friendOrder: undefined };

/* ================================== ADMIN: delivery ================================== */
console.log('\nADMIN (Super Admin: riders, dispatch)');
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

  await step('riders: add one in the UI, then put them off duty (on delivery is not something staff can pick)', async () => {
    await page.goto(`${ADMIN}/delivery`);
    await page.getByRole('tab', { name: 'Riders' }).click();
    await page.getByRole('button', { name: 'Add rider' }).click();
    await page.getByLabel('Name').fill(uiRiderName);
    await page.getByLabel('Phone').fill(phone());
    assert((await page.getByLabel('Status').locator('option', { hasText: 'On delivery' }).count()) === 0, '"On delivery" is offered as a status');
    await page.getByLabel(zone.name, { exact: true }).check();
    await page.getByRole('button', { name: 'Save rider' }).click();
    await page.getByText('Rider added').first().waitFor({ timeout: 15000 });
    const mine = (await ridersList()).find((r) => r.name === uiRiderName);
    assert(mine && mine.status === 'AVAILABLE' && mine.zoneIds.includes(zone.id), 'the rider was not saved correctly');
    created.riders.push(mine.id);
    await page.getByRole('button', { name: `Edit ${uiRiderName}` }).click();
    await page.getByLabel('Status').selectOption('OFF_DUTY');
    await page.getByRole('button', { name: 'Save rider' }).click();
    await page.getByText('Rider updated').first().waitFor({ timeout: 15000 });
    assert((await ridersList()).find((r) => r.id === mine.id).status === 'OFF_DUTY', 'the rider is not off duty');
    await shot(page, 'admin-riders');
  });

  await step('an order cannot go out without a rider; the rider list offers only on-duty riders who cover the zone', async () => {
    state.shopperOrder = await paidOrder(shopper, 3); // ₦6,000 => 60 points
    await page.goto(`${ADMIN}/orders/${state.shopperOrder.id}`);
    await page.getByRole('heading', { name: `Order ${state.shopperOrder.number}` }).waitFor({ timeout: 20000 });
    for (const label of ['Confirmed', 'Processing', 'Packed', 'Ready for dispatch']) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      await page.getByText(`Order marked ${label}`).first().waitFor({ timeout: 15000 });
    }
    const out = page.getByRole('button', { name: 'Out for delivery', exact: true });
    await out.waitFor({ timeout: 10000 });
    assert(await out.isDisabled(), 'the "Out for delivery" button should wait for a rider');
    await page.getByText('Assign a rider (below)').first().waitFor({ timeout: 5000 });
    const options = await page.getByLabel('Rider', { exact: true }).locator('option').allTextContents();
    assert(options.some((t) => t.includes(standby.name)), 'the on-duty rider is not offered');
    assert(!options.some((t) => t.includes(uiRiderName)), 'an off-duty rider is offered');
    await shot(page, 'admin-order-rider');
  });

  await step('assign a rider, send the order out: the rider shows on delivery; delivering frees them', async () => {
    const page = adminPage;
    await page.getByLabel('Rider', { exact: true }).selectOption({ label: `${standby.name} · available` });
    await page.getByText('Rider assigned', { exact: true }).first().waitFor({ timeout: 15000 });
    const out = page.getByRole('button', { name: 'Out for delivery', exact: true });
    await until(async () => !(await out.isDisabled()), 'the button to enable', 10000);
    await out.click();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByText('Order marked Out for delivery').first().waitFor({ timeout: 15000 });
    let r = (await ridersList()).find((x) => x.id === standby.id);
    assert(r.status === 'ON_DELIVERY' && r.activeOrders === 1, `rider is ${r.status}/${r.activeOrders}`);
    await page.goto(`${ADMIN}/delivery`);
    await page.getByRole('tab', { name: 'Riders' }).click();
    const row = page.getByRole('row', { name: new RegExp(standby.name) });
    await row.getByText('On delivery').waitFor({ timeout: 15000 });
    await page.getByRole('tab', { name: 'Assignments' }).click();
    await page.getByRole('link', { name: state.shopperOrder.number }).waitFor({ timeout: 15000 });
    await shot(page, 'admin-assignments');
    await page.goto(`${ADMIN}/orders/${state.shopperOrder.id}`);
    await page.getByRole('button', { name: 'Delivered', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByText('Order marked Delivered').first().waitFor({ timeout: 15000 });
    r = (await ridersList()).find((x) => x.id === standby.id);
    assert(r.status === 'AVAILABLE' && r.activeOrders === 0 && r.completedToday >= 1, `rider is ${r.status}/${r.activeOrders}/${r.completedToday}`);
  });
}

/* ================================== STORE: points ================================== */
console.log('\nSTORE (real customers: points, tiers, referrals)');
const { context: shopperContext, page: shopperPage } = await newPage('store-shopper');
const { context: referrerContext, page: referrerPage } = await newPage('store-referrer');
{
  await step('the delivered order credits points the customer sees on the Rewards page', async () => {
    const page = shopperPage;
    await storeLogin(page, shopper.email);
    await until(async () => (await rewardsOf(shopper)).account.balance === 60, 'the 60 points to be credited');
    await page.goto(`${STORE}/account/rewards`);
    await page.getByText(`Order ${state.shopperOrder.number} delivered`).first().waitFor({ timeout: 20000 });
    await page.getByText('60', { exact: true }).first().waitFor({ timeout: 10000 });
    await page.getByText(/BRONZE tier/).first().waitFor({ timeout: 10000 });
    await shot(page, 'store-rewards');
  });

  await step('a friend registers with the referral code in the UI, and the referrer sees them waiting', async () => {
    const { context: fc, page: fp } = await newPage('store-friend');
    await fp.goto(`${STORE}/register?ref=${referrer.referralCode}`);
    await until(async () => (await fp.getByLabel('Referral code (optional)').inputValue()).toUpperCase() === referrer.referralCode, 'the referral link to fill the code', 15000);
    const friendEmail = `e2e-friend-${tag}@example.com`;
    const friendName = `E2E Friend ${tag}`;
    await fp.getByLabel('Full name').fill(friendName);
    await fp.getByLabel('Email').fill(friendEmail);
    await fp.getByLabel('Phone number').fill(phone());
    await fp.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await fp.getByRole('button', { name: 'Create account' }).click();
    await fp.waitForURL((u) => !u.pathname.startsWith('/register'), { timeout: 30000 });
    await fc.close();
    state.friend = await loginHandle(friendEmail, friendName);
    const view = await until(async () => {
      const v = await rewardsOf(referrer);
      return v.referrals.length === 1 ? v : null;
    }, 'the referral to be recorded');
    assert(view.referrals[0].status === 'PENDING', `referral is ${view.referrals[0].status}`);
    currentPage = referrerPage;
    await storeLogin(referrerPage, referrer.email);
    await referrerPage.goto(`${STORE}/account/referrals`);
    await referrerPage.getByText(referrer.referralCode).first().waitFor({ timeout: 20000 });
    await referrerPage.getByText(shortName(friendName)).first().waitFor({ timeout: 20000 }); // first name and last initial only
    await referrerPage.getByText('Signed up').first().waitFor({ timeout: 10000 });
    assert((await referrerPage.getByText(friendName).count()) === 0, "the friend's full name is shown to the referrer");
    await shot(referrerPage, 'store-referrals');
  });

  await step("the friend's first delivered order (over the minimum) pays the referrer once", async () => {
    const page = referrerPage;
    currentPage = page;
    state.friendOrder = await paidOrder(state.friend, 3); // ₦6,000, above the ₦5,000 minimum
    await deliverViaApi(state.friendOrder.id, standby.id);
    const view = await until(async () => {
      const v = await rewardsOf(referrer);
      return v.account.balance === 500 ? v : null;
    }, 'the referral reward to be credited');
    assert(view.referrals[0].status === 'REWARDED' && view.referrals[0].rewardPoints === 500, 'the referral is not rewarded');
    await page.goto(`${STORE}/account/referrals`);
    await page.getByText('Rewarded').first().waitFor({ timeout: 20000 });
    await page.getByText('+500 pts').first().waitFor({ timeout: 10000 });
    await page.goto(`${STORE}/account/rewards`);
    await page.getByText(`Referral reward: ${shortName(state.friend.name)}`).first().waitFor({ timeout: 20000 });
    // a second delivered order does not pay again
    const second = await paidOrder(state.friend, 3);
    await deliverViaApi(second.id, standby.id);
    await until(async () => (await rewardsOf(state.friend)).account.balance === 120, "the friend's own points");
    assert((await rewardsOf(referrer)).account.balance === 500, 'the referrer was paid a second time');
  });
}

/* ================================== ADMIN: rewards and campaigns ================================== */
console.log('\nADMIN (Super Admin: rewards, referrals, campaigns)');
{
  const page = adminPage;
  currentPage = page;

  await step('referrals and the ledger show what happened, and the friend is searchable', async () => {
    await page.goto(`${ADMIN}/rewards`);
    await page.getByRole('tab', { name: 'Referrals' }).click();
    await page.getByText(referrer.name).first().waitFor({ timeout: 20000 });
    await page.getByText(state.friend.name).first().waitFor({ timeout: 10000 });
    await page.locator('table').getByText('Rewarded').first().waitFor({ timeout: 10000 });
    await page.getByRole('tab', { name: 'Ledger' }).click();
    await page.getByLabel('Search').fill(state.friend.name);
    await page.getByText(`Order ${state.friendOrder.number} delivered`).first().waitFor({ timeout: 20000 });
    await shot(page, 'admin-ledger');
  });

  await step('an adjustment adds points; taking away more than the balance is refused with a clear message', async () => {
    await page.getByRole('button', { name: 'Adjust points' }).click();
    await page.getByLabel('Customer', { exact: true }).selectOption({ label: shopper.name });
    await page.getByLabel('Points (+/−)').fill('25');
    await page.getByLabel('Reason').fill('e2e: goodwill credit');
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await page.getByText(`Added 25 points for ${shopper.name}`).first().waitFor({ timeout: 15000 });
    assert((await rewardsOf(shopper)).account.balance === 85, 'the balance is not 85');
    await page.getByRole('button', { name: 'Adjust points' }).click();
    await page.getByLabel('Customer', { exact: true }).selectOption({ label: shopper.name });
    await page.getByLabel('Points (+/−)').fill('-1000');
    await page.getByLabel('Reason').fill('e2e: too much');
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await page.getByText(/only 85 points/).first().waitFor({ timeout: 15000 });
    assert((await rewardsOf(shopper)).account.balance === 85, 'the balance changed');
    await page.getByRole('button', { name: 'Cancel' }).click();
  });

  await step('the rules save as a new version; a stale save is refused instead of overwriting', async () => {
    const base = (await admin('GET', '/admin/rewards/rules')).body;
    const seeded = await admin('PUT', '/admin/rewards/rules', { ...base, updatedAt: undefined }); // stores a first version, so the form has something to match against
    assert(seeded.status === 200 && seeded.body.updatedAt, `could not store the rules: ${seeded.status}`);
    await page.goto(`${ADMIN}/rewards`);
    const field = page.getByLabel('Reward per qualified referral (points)');
    await field.waitFor({ timeout: 20000 });
    await field.fill('600');
    // someone else saves first
    const current = (await admin('GET', '/admin/rewards/rules')).body;
    const other = await admin('PUT', '/admin/rewards/rules', { ...current, referralRewardPoints: 550 }, { 'If-Match': current.updatedAt });
    assert(other.status === 200, `the other save failed: ${other.status}`);
    await page.getByRole('button', { name: 'Save rules' }).click();
    await page.getByText(/changed by someone else/i).first().waitFor({ timeout: 15000 });
    assert((await admin('GET', '/admin/rewards/rules')).body.referralRewardPoints === 550, 'the stale save overwrote the change');
    await page.reload();
    await page.getByLabel('Reward per qualified referral (points)').fill('600');
    await page.getByRole('button', { name: 'Save rules' }).click();
    await page.getByText('Rewards rules saved').first().waitFor({ timeout: 15000 });
    assert((await admin('GET', '/admin/rewards/rules')).body.referralRewardPoints === 600, 'the rules did not save');
    const now = (await admin('GET', '/admin/rewards/rules')).body;
    await admin('PUT', '/admin/rewards/rules', { ...now, referralRewardPoints: 500 }, { 'If-Match': now.updatedAt }); // back to the default
  });

  await step("refunding the friend's qualifying order takes the points and the referral reward back", async () => {
    const refund = await admin('POST', `/admin/payments/${state.friendOrder.id}/refund`, { reason: 'e2e: refund after delivery' }, { 'Idempotency-Key': randomUUID() });
    assert(refund.status === 200, `refund failed: ${refund.status} ${JSON.stringify(refund.body)}`);
    await until(async () => (await rewardsOf(referrer)).account.balance === 0, "the referrer's reward to be taken back");
    const friendView = await until(async () => {
      const v = await rewardsOf(state.friend);
      return v.account.balance === 60 ? v : null; // the refunded order's 60 points are gone, the second order's 60 stay
    }, "the friend's points to be taken back");
    assert(friendView.transactions.some((t) => t.points === -60), 'no reversal entry for the friend');
    await referrerPage.goto(`${STORE}/account/rewards`);
    await referrerPage.getByText(/Referral reward reversed/).first().waitFor({ timeout: 20000 });
    await referrerPage.goto(`${STORE}/account/referrals`);
    await referrerPage.getByText('Signed up').first().waitFor({ timeout: 20000 }); // waiting again for a qualifying order
    currentPage = page;
    await page.goto(`${ADMIN}/rewards`);
    await page.getByRole('tab', { name: 'Referrals' }).click();
    await page.locator('table').getByText('Pending').first().waitFor({ timeout: 20000 });
  });

  await step('campaigns: create, schedule, activate, end, delete; reach is not made up', async () => {
    const name = `E2E Campaign ${tag}`;
    await page.goto(`${ADMIN}/campaigns`);
    await page.getByRole('button', { name: 'New campaign' }).click();
    await page.getByLabel('Name').fill(name);
    await page.getByRole('button', { name: 'Save campaign' }).click();
    await page.getByText(`${name} created as draft`).first().waitFor({ timeout: 15000 });
    const row = page.getByRole('row', { name: new RegExp(name) });
    await row.getByText('Draft', { exact: true }).waitFor({ timeout: 10000 });
    assert((await row.getByText('–', { exact: true }).count()) >= 1, 'reach should be a dash until messages are delivered');
    created.campaigns.push((await admin('GET', '/admin/campaigns')).body.find((c) => c.name === name).id);
    await row.getByRole('button', { name: 'Schedule' }).click();
    await row.getByText('Scheduled', { exact: true }).waitFor({ timeout: 15000 });
    await row.getByRole('button', { name: 'Activate' }).click();
    await row.getByText('Active', { exact: true }).waitFor({ timeout: 15000 });
    assert((await row.getByRole('button', { name: 'Schedule' }).count()) === 0, 'an active campaign offers going back');
    await row.getByRole('button', { name: 'End campaign' }).click();
    await row.getByText('Ended', { exact: true }).waitFor({ timeout: 15000 });
    assert((await row.getByRole('button').filter({ hasText: /Schedule|Activate|End campaign|Move to draft/ }).count()) === 0, 'an ended campaign offers a move');
    await shot(page, 'admin-campaigns');
    await row.getByRole('button', { name: `Delete ${name}` }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('Campaign deleted').first().waitFor({ timeout: 15000 });
    assert(!(await admin('GET', '/admin/campaigns')).body.some((c) => c.name === name), 'the campaign is still there');
  });

  await step('the audit log recorded the delivery, rewards and campaign actions', async () => {
    const audit = (await admin('GET', '/admin/audit?pageSize=100')).body.items;
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ['delivery.rider_created', 'delivery.rider_updated', 'order.rider_assigned', 'rewards.points_adjusted', 'rewards.rules_updated', 'campaign.created', 'campaign.status_changed', 'campaign.deleted']) assert(actions.has(a), `no audit entry for ${a}`);
  });
}
await adminContext.close();
await shopperContext.close();
await referrerContext.close();

/* ================================== cleanup ================================== */
console.log('\nCleaning up test data');
{
  for (const id of created.campaigns) await admin('DELETE', `/admin/campaigns/${id}`);
  for (const id of created.riders) await admin('DELETE', `/admin/delivery/riders/${id}`);
  await admin('PATCH', `/admin/products/${product.id}/status`, { status: 'ARCHIVED' }); // on orders, so it cannot be deleted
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
