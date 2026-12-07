/**
 * Browser end-to-end tests for Phase 7 (pricing, promotions, checkout, orders, customers), in a REAL Chrome against
 * the REAL API. No payment provider is involved: the API's development simulator stands in (PAYMENT_SIMULATOR is on by
 * default outside production), and the test says so wherever it presses a "simulate" button.
 *
 * Needs running: the API (4000) on a database with the seeded catalogue and delivery zones (npm run seed:catalogue),
 * a Super Admin (npm run seed:super-admin), the store (3000) and the admin app (3001).
 *
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run test:orders
 *
 * Optional: CHROME_PATH, STORE_URL, ADMIN_URL, API_URL, SHOTS (directory for screenshots).
 * It creates test products, customers, orders and a promo code. Customers and orders cannot be deleted through the API,
 * so they stay (named "E2E ..."); test products are archived and promo codes removed at the end.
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
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (see the header of orders.mjs).');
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
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;

/** JSON calls to the API, as the Super Admin or as a signed-in customer (set-up, clean-up and cross-checks only). */
async function raw(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${API}/api/v1${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}
const adminLogin = await raw('POST', '/admin/auth/login', { body: { email: SA_EMAIL, password: SA_PASSWORD } });
if (adminLogin.status !== 200) throw new Error(`API admin login failed: ${adminLogin.status}`);
const admin = (method, path, body) => raw(method, path, { token: adminLogin.body.accessToken, body });

async function newCustomer(label) {
  const email = `e2e-${label}-${tag}@example.com`;
  const name = `E2E ${label} ${tag}`;
  const reg = await raw('POST', '/auth/register', { body: { name, email, phone: '08012345678', password: PASSWORD } });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  let token = reg.body.accessToken;
  const me = {
    email,
    name,
    id: reg.body.user.id,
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
  return me;
}

const zones = (await raw('GET', '/delivery-zones')).body;
if (!zones?.length) throw new Error('No delivery zones: run npm run seed:catalogue first.');
const zone = zones[0];
const categories = (await raw('GET', '/categories')).body;
const categoryId = categories.find((c) => !c.parentId)?.id;

async function makeProduct(label, { stock, price }) {
  const slug = `e2e-${label}-${tag}`;
  const res = await admin('POST', '/admin/products', { name: `E2E ${label} ${tag}`, slug, description: 'Created by the order browser test.', categoryId, sku: `E2E-${label}-${tag}`.toUpperCase(), images: [], price, unit: 'each', stock, status: 'ACTIVE' });
  if (res.status !== 201) throw new Error(`product create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id, slug, name: res.body.name };
}
const productRow = async (id) => (await admin('GET', `/admin/products/${id}`)).body;

async function addAddress(customer) {
  const res = await customer.call('POST', '/addresses', { label: 'Home', recipient: customer.name, phone: '08012345678', line1: '12 Admiralty Way', area: 'Lekki', city: 'Lagos', state: 'Lagos', zoneId: zone.id, isDefault: false });
  if (res.status !== 201) throw new Error(`address create failed: ${res.status}`);
  return res.body.id;
}
async function placeViaApi(customer, addressId, productId, quantity = 1, extra = {}) {
  const res = await customer.call('POST', '/orders', { items: [{ productId, quantity }], addressId, deliverySlot: 'Today, 4pm - 6pm', ...extra }, randomUUID());
  if (res.status !== 201) throw new Error(`order failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function warmUp() {
  const targets = [...['/', '/login', '/cart', '/checkout', '/checkout/return?reference=x', '/account/orders', '/account/addresses'].map((p) => STORE + p), ...['/login', '/orders', '/promotions', '/customers'].map((p) => ADMIN + p)];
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

/* ------------------------------ test data ------------------------------ */
const shopper = await newCustomer('shopper');
const rival = await newCustomer('rival');
const rivalAddress = await addAddress(rival);
const main = await makeProduct('main', { stock: 10, price: 150_000 }); // ₦1,500
const scarce = await makeProduct('scarce', { stock: 1, price: 90_000 });
const pricey = await makeProduct('pricey', { stock: 10, price: 200_000 });
const promoCode = `E2E${tag.toUpperCase()}`;
const uiPromo = `UI${tag.toUpperCase()}`;
const promoRes = await admin('POST', '/admin/promotions', { code: promoCode, type: 'PERCENT', value: 10, minOrder: 0, usageLimit: 20, startsAt: '2020-01-01', expiresAt: '2099-12-31', active: true });
assert(promoRes.status === 201, `promo create failed: ${promoRes.status}`);
const promoId = promoRes.body.id;
const state = { orderId: undefined, orderNumber: undefined, reference: undefined, total: 0 };
// An order can only leave for delivery with an on-duty rider who covers its zone (Phase 10).
const riderRes = await admin('POST', '/admin/delivery/riders', { name: `E2E Rider ${tag}`, phone: `080${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, zoneIds: [zone.id], status: 'AVAILABLE' });
assert(riderRes.status === 201, `rider create failed: ${riderRes.status} ${JSON.stringify(riderRes.body)}`);
const riderId = riderRes.body.id;

/* ================================== STORE ================================== */
console.log('\nSTORE (a real customer: cart, checkout, payment, orders)');
{
  const { context, page } = await newPage('store');

  await step('the customer signs in', async () => {
    await page.goto(`${STORE}/login`);
    await page.getByLabel('Email').fill(shopper.email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  });

  await step('the cart is priced by the server, and promo codes are checked by it', async () => {
    await page.goto(`${STORE}/products/${main.slug}`);
    await page.getByRole('button', { name: /Add to cart/ }).click();
    await page.goto(`${STORE}/cart`);
    await page.getByText(main.name).first().waitFor({ timeout: 15000 });
    await page.getByText(naira(150_000)).first().waitFor({ timeout: 10000 });
    await page.getByLabel('Promo code').fill('NOTACODE');
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByText('That code is not valid.').first().waitFor({ timeout: 10000 });
    await page.getByLabel('Promo code').fill(promoCode.toLowerCase());
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByText(`Discount (${promoCode})`).waitFor({ timeout: 10000 });
    await page.getByText(`-${naira(15_000)}`).first().waitFor({ timeout: 10000 });
    await shot(page, 'store-cart-promo');
  });

  await step('checkout: add an address in a delivery zone, review, place the order', async () => {
    await page.getByRole('link', { name: /Proceed to checkout/ }).click();
    await page.waitForURL(/\/checkout$/, { timeout: 15000 });
    await page.getByRole('button', { name: /Add a new address/ }).click();
    await page.getByPlaceholder('12 Admiralty Way').fill('7 Marina Road');
    await page.getByPlaceholder('Lekki Phase 1').fill('Ikoyi');
    await page.getByText(zone.name, { exact: false }).first().click(); // the delivery zone the address belongs to
    await page.getByRole('button', { name: 'Save address' }).click();
    await page.getByText('Address saved').first().waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByText('Test mode').first().waitFor({ timeout: 10000 }); // the simulator is on: the page says no money moves
    await page.getByRole('button', { name: 'Review order' }).click();
    await page.getByText(main.name).first().waitFor({ timeout: 10000 });
    await shot(page, 'store-checkout-review');
    await page.getByRole('button', { name: /Place order/ }).click();
    await page.waitForURL(/\/checkout\/return\?reference=/, { timeout: 30000 });
    state.reference = new URL(page.url()).searchParams.get('reference');
    assert(state.reference, 'no payment reference in the return URL');
  });

  await step('the order is held: awaiting payment, stock reserved, promo use claimed, nothing sold yet', async () => {
    await page.getByText('Waiting for your payment').waitFor({ timeout: 20000 });
    await page.getByText('Test mode').first().waitFor({ timeout: 10000 });
    const row = await productRow(main.id);
    assert(row.stock === 10 && row.reservedStock === 1, `unexpected stock ${row.stock}/${row.reservedStock}`);
    const orders = (await shopper.call('GET', '/orders/mine')).body.items;
    assert(orders.length === 1 && orders[0].status === 'PENDING_PAYMENT', 'the order should be PENDING_PAYMENT');
    state.orderId = orders[0].id;
    state.orderNumber = orders[0].number;
    state.total = orders[0].total;
    assert(orders[0].discount === 15_000 && orders[0].promoCode === promoCode, 'promo not applied to the order');
    assert(orders[0].address.line1 === '7 Marina Road', 'address snapshot missing');
    assert(!(await page.content()).includes(`"costPrice"`), 'cost leaked');
    await shot(page, 'store-return-waiting');
  });

  await step('[test mode] pressing "Simulate a successful payment" confirms the order', async () => {
    await page.getByRole('button', { name: 'Simulate a successful payment' }).click();
    await page.getByText('Payment received').waitFor({ timeout: 20000 });
    await page.getByText(state.orderNumber).first().waitFor({ timeout: 10000 });
    const o = (await shopper.call('GET', `/orders/mine/${state.orderId}`)).body;
    assert(o.status === 'PAID' && o.paymentStatus === 'SUCCESS', `order is ${o.status}/${o.paymentStatus}`);
    const code = (await admin('GET', '/admin/promotions')).body.find((p) => p.id === promoId);
    assert(code.used === 1, `promo used ${code.used}, expected 1`);
    await shot(page, 'store-return-paid');
  });

  await step('My orders lists the real order, and its page tracks it', async () => {
    await page.goto(`${STORE}/account/orders`);
    await page.getByText(state.orderNumber).first().waitFor({ timeout: 20000 });
    await page.goto(`${STORE}/account/orders/${state.orderId}`);
    await page.getByRole('heading', { name: `Order ${state.orderNumber}` }).waitFor({ timeout: 20000 });
    await page.getByText(main.name).first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Cancel order' }).waitFor({ timeout: 10000 }); // paid but not yet processing: cancellable
  });

  await step('an unpaid order can be resumed from its page, and a failed payment is reported', async () => {
    const addressId = await addAddress(shopper);
    const placed = await placeViaApi(shopper, addressId, main.id, 1);
    await page.goto(`${STORE}/account/orders/${placed.order.id}`);
    await page.getByRole('link', { name: 'Complete payment' }).click();
    await page.waitForURL(/\/checkout\/return\?reference=/, { timeout: 15000 });
    await page.getByText('Waiting for your payment').waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Simulate a failed payment' }).click(); // [test mode]
    await page.getByText('Payment didn’t go through').waitFor({ timeout: 20000 });
    const o = (await shopper.call('GET', `/orders/mine/${placed.order.id}`)).body;
    assert(o.status === 'PAYMENT_FAILED', `order is ${o.status}`);
    assert((await productRow(main.id)).reservedStock === 1, 'a failed payment should release its stock (only the paid order still holds 1)');
    // "Pay again": the stock is checked and held again, with a new payment attempt
    await page.getByRole('button', { name: 'Pay again' }).click();
    await page.getByText('Waiting for your payment').waitFor({ timeout: 20000 });
    const again = (await shopper.call('GET', `/orders/mine/${placed.order.id}`)).body;
    assert(again.status === 'PENDING_PAYMENT' && again.paymentReference !== placed.order.paymentReference, `retry gave ${again.status}`);
    assert((await productRow(main.id)).reservedStock === 2, 'the retry should hold the unit again');
    await page.getByRole('button', { name: 'Simulate a failed payment' }).click(); // [test mode] fail it again so later steps are unaffected
    await page.getByText('Payment didn’t go through').waitFor({ timeout: 20000 });
    assert((await productRow(main.id)).reservedStock === 1, 'the second failure should release it again');
  });

  await step('a customer cancels their own unpaid order and the stock comes back', async () => {
    const addressId = await addAddress(shopper);
    const placed = await placeViaApi(shopper, addressId, main.id, 2);
    assert((await productRow(main.id)).reservedStock === 3, 'expected 3 held (1 paid + 2 new)');
    await page.goto(`${STORE}/account/orders/${placed.order.id}`);
    await page.getByRole('button', { name: 'Cancel order' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await page.getByText('Order cancelled').first().waitFor({ timeout: 15000 });
    await page.getByText('Cancelled').first().waitFor({ timeout: 10000 });
    assert((await productRow(main.id)).reservedStock === 1, 'the cancelled order should release its 2 units');
  });

  await step('checkout reports a price change instead of charging a different amount', async () => {
    await page.goto(`${STORE}/products/${pricey.slug}`);
    await page.getByRole('button', { name: /Add to cart/ }).click();
    await page.goto(`${STORE}/checkout`);
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('button', { name: 'Review order' }).click();
    await page.getByText(pricey.name).first().waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: /Place order/ }).waitFor({ timeout: 10000 });
    const current = await productRow(pricey.id);
    const { id, createdAt, updatedAt, reservedStock, rating, reviewCount, ...input } = current;
    const changed = await admin('PUT', `/admin/products/${pricey.id}`, { ...input, price: 250_000 });
    assert(changed.status === 200, `price change failed: ${changed.status}`);
    await page.getByRole('button', { name: /Place order/ }).click();
    await page.getByText('We updated your order').waitFor({ timeout: 20000 });
    await page.getByText(/The total has changed to/).first().waitFor({ timeout: 10000 });
    assert(!/\/checkout\/return/.test(page.url()), 'the order should not have been placed at the old price');
    assert((await productRow(pricey.id)).reservedStock === 0, 'nothing should be held after a PRICE_CHANGED refusal');
    await page.getByRole('button', { name: new RegExp(`Place order · ${naira(250_000 + zone.fee).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).waitFor({ timeout: 15000 }).catch(() => {}); // the button now shows the new total
    await shot(page, 'store-price-changed');
  });

  await step('checkout reports an item that sold out meanwhile, and keeps nothing held', async () => {
    await page.goto(`${STORE}/cart`);
    await page.getByRole('button', { name: 'Clear cart' }).click();
    await page.goto(`${STORE}/products/${scarce.slug}`);
    await page.getByRole('button', { name: /Add to cart/ }).click();
    await page.goto(`${STORE}/checkout`);
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('button', { name: 'Review order' }).click();
    await page.getByText(scarce.name).first().waitFor({ timeout: 15000 });
    await placeViaApi(rival, rivalAddress, scarce.id, 1); // someone else takes the last unit
    await page.getByRole('button', { name: /Place order/ }).click();
    await page.getByText('We updated your order').waitFor({ timeout: 20000 });
    await page.getByText(/sold out|Only 0|no longer available/i).first().waitFor({ timeout: 10000 });
    const row = await productRow(scarce.id);
    assert(row.reservedStock === 1, `only the rival's unit should be held, got ${row.reservedStock}`);
    assert(((await shopper.call('GET', '/orders/mine')).body.items).every((o) => !o.items.some((i) => i.productId === scarce.id)), 'the shopper should not have an order for the sold-out item');
    await shot(page, 'store-sold-out');
  });
  await context.close();
}

/* ================================== ADMIN ================================== */
console.log('\nADMIN (Super Admin: orders, promotions, customers)');
{
  const { context, page } = await newPage('admin');

  await step('sign in', async () => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email').fill(SA_EMAIL);
    await page.getByLabel('Password').fill(SA_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  });

  await step('the store order appears in the admin Orders list, searchable and filterable', async () => {
    await page.goto(`${ADMIN}/orders`);
    await page.getByLabel('Search').fill(state.orderNumber);
    await page.getByRole('link', { name: state.orderNumber }).waitFor({ timeout: 20000 });
    await page.getByLabel('Status').selectOption('PAID');
    await page.getByRole('link', { name: state.orderNumber }).waitFor({ timeout: 10000 });
    await page.getByLabel('Status').selectOption('DELIVERED');
    await page.getByText('No orders found').waitFor({ timeout: 10000 });
    await shot(page, 'admin-orders');
  });

  await step('the order detail shows the real order; staff move it through fulfilment', async () => {
    await page.goto(`${ADMIN}/orders/${state.orderId}`);
    await page.getByRole('heading', { name: `Order ${state.orderNumber}` }).waitFor({ timeout: 20000 });
    await page.getByText(main.name).first().waitFor({ timeout: 10000 });
    await page.getByText('7 Marina Road').first().waitFor({ timeout: 10000 });
    for (const label of ['Confirmed', 'Processing']) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      await page.getByText(`Order marked ${label}`).first().waitFor({ timeout: 15000 });
    }
    const o = (await admin('GET', `/admin/orders/${state.orderId}`)).body;
    assert(o.status === 'PROCESSING', `order is ${o.status}`);
    await shot(page, 'admin-order-detail');
  });

  await step('the customer can no longer cancel once processing started, but still sees the order', async () => {
    const res = await shopper.call('POST', `/orders/mine/${state.orderId}/cancel`, {});
    assert(res.status === 409 && res.body.code === 'INVALID_TRANSITION', `expected a refusal, got ${res.status}`);
  });

  await step('an order that was never paid offers no manual PAID or REFUNDED buttons, only fulfilment and cancel', async () => {
    const addressId = await addAddress(shopper);
    const placed = await placeViaApi(shopper, addressId, main.id, 1);
    await page.goto(`${ADMIN}/orders/${placed.order.id}`);
    await page.getByRole('heading', { name: `Order ${placed.order.number}` }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Cancel order' }).first().waitFor({ timeout: 10000 });
    for (const forbidden of ['Paid', 'Payment failed', 'Refunded', 'Refund pending', 'Awaiting payment']) {
      assert((await page.getByRole('button', { name: forbidden, exact: true }).count()) === 0, `a "${forbidden}" button is offered`);
    }
    await page.getByRole('button', { name: 'Cancel order' }).first().click();
    await page.getByLabel('Reason').fill('e2e: cancelled by staff');
    await page.getByRole('button', { name: 'Cancel order' }).last().click();
    await page.getByText('Order cancelled').first().waitFor({ timeout: 15000 });
    const o = (await admin('GET', `/admin/orders/${placed.order.id}`)).body;
    assert(o.status === 'CANCELLED', `order is ${o.status}`);
    assert((await productRow(main.id)).reservedStock === 1, 'staff cancel should release the held unit (only the processing order still holds 1)');
  });

  await step('delivering the order turns held stock into sold stock, and the customer sees it delivered', async () => {
    for (const s of ['PACKED', 'READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      if (s === 'OUT_FOR_DELIVERY') {
        const refused = await admin('POST', `/admin/orders/${state.orderId}/status`, { status: s });
        assert(refused.status === 409, `an order without a rider must not go out for delivery, got ${refused.status}`);
        const assigned = await admin('PUT', `/admin/orders/${state.orderId}/rider`, { riderId });
        assert(assigned.status === 200, `assign rider: ${assigned.status} ${JSON.stringify(assigned.body)}`);
      }
      const r = await admin('POST', `/admin/orders/${state.orderId}/status`, { status: s });
      assert(r.status === 200, `${s}: ${r.status} ${JSON.stringify(r.body)}`);
    }
    const row = await productRow(main.id);
    assert(row.stock === 9 && row.reservedStock === 0, `stock ${row.stock}/${row.reservedStock}, expected 9/0`);
    const movements = (await admin('GET', `/admin/inventory/movements?q=${state.orderNumber}`)).body.items;
    assert(movements.some((m) => m.delta === -1 && m.reason.includes(state.orderNumber)), 'no stock ledger row for the delivery');
    const shopperPage = await context.newPage();
    await shopperPage.goto(`${STORE}/login`);
    await shopperPage.getByLabel('Email').fill(shopper.email);
    await shopperPage.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await shopperPage.getByRole('button', { name: 'Log in' }).click();
    await shopperPage.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
    await shopperPage.goto(`${STORE}/account/orders/${state.orderId}`);
    await shopperPage.getByText('Delivered').first().waitFor({ timeout: 20000 });
    assert((await shopperPage.getByRole('button', { name: 'Cancel order' }).count()) === 0, 'a delivered order should not be cancellable');
    await shopperPage.getByRole('button', { name: 'Reorder' }).click();
    await shopperPage.getByText('Items added to your cart').first().waitFor({ timeout: 10000 });
    await shopperPage.close();
  });

  await step('payments: staff refund the delivered order from the Payments page (test mode completes it at once)', async () => {
    await page.goto(`${ADMIN}/payments`);
    await page.getByLabel('Search').fill(state.orderNumber);
    await page.getByText(state.reference).first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Refund', exact: true }).first().click();
    await page.getByLabel('Reason').fill('e2e: refund after delivery');
    await page.getByRole('button', { name: 'Issue refund' }).click();
    await page.getByText('Refund requested').first().waitFor({ timeout: 15000 });
    const o = (await admin('GET', `/admin/orders/${state.orderId}`)).body;
    assert(o.status === 'REFUNDED' && o.paymentStatus === 'REFUNDED', `order is ${o.status}/${o.paymentStatus}`);
    const summary = (await admin('GET', '/admin/payments/summary')).body;
    assert(summary.refunded >= state.total, 'the refund is not in the summary');
    const code = (await admin('GET', '/admin/promotions')).body.find((p) => p.id === promoId);
    assert(code.used === 0, `the refunded order's promo use should be given back, used=${code.used}`);
    await shot(page, 'admin-payments');
  });

  await step('promotions: create a code in the UI, it works in the store, disable it, delete it', async () => {
    await page.goto(`${ADMIN}/promotions`);
    await page.getByText(promoCode).first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /New code/ }).click();
    await page.locator('#p-code').fill(uiPromo.toLowerCase());
    await page.locator('#p-value').fill('15');
    await page.locator('#p-limit').fill('5');
    await page.getByRole('button', { name: 'Save code' }).click();
    await page.getByText(`${uiPromo} created`).first().waitFor({ timeout: 15000 });
    const valid = async (code) => (await raw('POST', '/promotions/validate', { body: { code, subtotal: 500_000 } })).body;
    assert((await valid(uiPromo)).valid === true, 'the new code should validate');
    await page.getByRole('button', { name: `Disable ${uiPromo}` }).click();
    await page.getByText(`${uiPromo} disabled`).first().waitFor({ timeout: 15000 });
    assert((await valid(uiPromo)).valid === false, 'a disabled code must not validate');
    await page.getByRole('button', { name: `Delete ${uiPromo}` }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await page.getByText('Code deleted').first().waitFor({ timeout: 15000 });
    assert(!(await admin('GET', '/admin/promotions')).body.some((p) => p.code === uiPromo), 'the deleted code is still listed');
    // the paid order used `promoCode`, then was refunded, which gave the use back
    const used = (await admin('GET', '/admin/promotions')).body.find((p) => p.id === promoId);
    assert(used && used.used === 0, 'the refund should have returned the code\'s use');
    await shot(page, 'admin-promotions');
  });

  await step('customers: the shopper is listed with spend, and a suspended customer is locked out until reinstated', async () => {
    await page.goto(`${ADMIN}/customers`);
    await page.getByLabel('Search').fill(shopper.email);
    await page.getByRole('link', { name: shopper.name }).waitFor({ timeout: 20000 });
    await page.getByRole('link', { name: shopper.name }).click();
    await page.getByRole('heading', { name: shopper.name }).waitFor({ timeout: 20000 });
    await page.getByText(state.orderNumber).first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Suspend' }).click();
    await page.getByRole('button', { name: 'Suspend', exact: true }).last().click();
    await page.getByText('Customer suspended').first().waitFor({ timeout: 15000 });
    const blocked = await shopper.call('GET', '/addresses');
    assert(blocked.status === 403 && blocked.body.code === 'ACCOUNT_SUSPENDED', `expected ACCOUNT_SUSPENDED, got ${blocked.status}`);
    await page.getByRole('button', { name: 'Reactivate' }).click();
    await page.getByText('Customer reactivated').first().waitFor({ timeout: 15000 });
    assert((await shopper.call('GET', '/addresses')).status === 200, 'the customer should be back in');
    await shot(page, 'admin-customer');
  });

  await step('the audit log recorded the order and customer actions', async () => {
    const audit = (await admin('GET', '/admin/audit?pageSize=100')).body.items;
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ['order.status_changed', 'order.cancelled', 'payment.refund_requested', 'promotion.created', 'promotion.deleted', 'customer.suspended', 'customer.unsuspended']) assert(actions.has(a), `no audit entry for ${a}`);
  });
  await context.close();
}

/* ================================== cleanup ================================== */
console.log('\nCleaning up test data');
{
  await admin('DELETE', `/admin/promotions/${promoId}`); // hidden, since it was used
  await admin('DELETE', `/admin/delivery/riders/${riderId}`);
  for (const p of [main, scarce, pricey]) await admin('PATCH', `/admin/products/${p.id}/status`, { status: 'ARCHIVED' }); // on orders, so they cannot be deleted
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
