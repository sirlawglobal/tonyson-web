/**
 * Account-side API seam. Addresses, orders, payments, rewards and notifications all come from the real API (API_CONTRACT 3.4, 3.5)
 * (docs/BACKEND_SEAM_CHECKLIST.md). Auth and profile live in ./auth.
 */
import type {
  Address,
  AddressInput,
  CreateOrderRequest,
  CreateOrderResponse,
  Notification,
  NotificationPreferences,
  Order,
  Paginated,
  RewardsOverview,
  VerifyPaymentResponse,
} from '@sirlawglobal/contracts';
import { ApiError, http } from './client';

/* ------------------------------- Addresses ------------------------------- */

export const listAddresses = (): Promise<Address[]> => http.get<Address[]>('/addresses');

/** Creates an address, or updates it when `id` is given. Empty optional fields are omitted (the server then clears them). */
export function saveAddress(input: AddressInput & { id?: string }): Promise<Address> {
  const { id, ...rest } = input;
  const body = { ...rest, line2: rest.line2?.trim() || undefined, zoneId: rest.zoneId || undefined };
  return id ? http.put<Address>(`/addresses/${encodeURIComponent(id)}`, body) : http.post<Address>('/addresses', body);
}

export const deleteAddress = (id: string): Promise<void> => http.delete<void>(`/addresses/${encodeURIComponent(id)}`);

export const setDefaultAddress = (id: string): Promise<void> => http.post<void>(`/addresses/${encodeURIComponent(id)}/default`);

/* --------------------------------- Orders -------------------------------- */

/** The customer's orders, newest first (up to the latest 100; the account pages do not page yet). */
export async function listMyOrders(): Promise<Order[]> {
  const page = await http.get<Paginated<Order>>('/orders/mine?pageSize=100');
  return page.items;
}

/** By id or by TNY- number. Null when there is no such order of the customer's (the page shows its not-found state). */
export async function getMyOrder(idOrNumber: string): Promise<Order | null> {
  try {
    return await http.get<Order>(`/orders/mine/${encodeURIComponent(idOrNumber)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** What the checkout sends: the request from the contract, plus the total the shopper saw so a price change is caught. */
export type PlaceOrderInput = CreateOrderRequest & { expectedTotal?: number };

const KEY_STORE = 'tny:order-key';

function newKey(): string {
  const c = globalThis.crypto as Partial<Crypto> & Pick<Crypto, 'getRandomValues'>;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  // Older browsers, or a page that is not on https: 128 random bits as hex (16-128 URL-safe characters are accepted).
  return Array.from(c.getRandomValues(new Uint8Array(16)), (b: number) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * One Idempotency-Key per distinct order attempt. If the connection drops after the server created the order and the
 * shopper clicks again, the SAME key is sent, so the server returns that order instead of creating a second one.
 */
function keyFor(payload: unknown): string {
  const hash = JSON.stringify(payload);
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY_STORE) ?? 'null') as { hash: string; key: string } | null;
    if (saved?.hash === hash) return saved.key;
    const key = newKey();
    sessionStorage.setItem(KEY_STORE, JSON.stringify({ hash, key }));
    return key;
  } catch {
    return newKey();
  }
}
function forgetKey() {
  try {
    sessionStorage.removeItem(KEY_STORE);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Places the order. The server re-prices, holds the stock and returns where to pay. Errors worth handling by code:
 * OUT_OF_STOCK (details name each short line), PRICE_CHANGED, PROMO_INVALID.
 */
export async function createOrder(input: PlaceOrderInput): Promise<CreateOrderResponse> {
  const key = keyFor(input);
  try {
    const res = await http.post<CreateOrderResponse>('/orders', input, { headers: { 'Idempotency-Key': key } });
    forgetKey();
    return res;
  } catch (e) {
    // A definite refusal means the next click is a new attempt. A dropped connection, a server error, or "still being
    // processed" keeps the key, so a retry cannot create a second order.
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.code !== 'CONFLICT') forgetKey();
    throw e;
  }
}

/** Cancels the customer's own order (allowed until staff start processing). The server releases the held stock. */
export const cancelOrder = (id: string): Promise<Order> => http.post<Order>(`/orders/mine/${encodeURIComponent(id)}/cancel`, {});

/* -------------------------------- Payments ------------------------------- */

/** Where this payment stands: what the checkout return page polls. */
export const verifyPayment = (reference: string): Promise<VerifyPaymentResponse> =>
  http.post<VerifyPaymentResponse>(`/payments/verify?reference=${encodeURIComponent(reference)}`);

/**
 * Pay for an order again: after a failed payment (the held stock was given back, so it is checked again; errors worth handling
 * are OUT_OF_STOCK and PROMO_INVALID), or to reopen the payment page of an order still waiting. Returns where to pay.
 */
export const retryPayment = (orderId: string): Promise<CreateOrderResponse['payment']> =>
  http.post<CreateOrderResponse['payment']>(`/payments/${encodeURIComponent(orderId)}/retry`, undefined, { headers: { 'Idempotency-Key': newKey() } });

/** Test mode only (the server answers 404 otherwise): pretend the payment succeeded or failed. */
export const simulatePayment = (reference: string, outcome: 'SUCCESS' | 'FAILED'): Promise<VerifyPaymentResponse> =>
  http.post<VerifyPaymentResponse>('/payments/simulate', { reference, outcome });

/* --------------------------------- Rewards ------------------------------- */
/**
 * The signed-in customer's points: balance, tier (from points ever earned, so spending never lowers it), the latest 50 history
 * entries and the friends they referred. Points are credited when an order is delivered and taken back if it is refunded.
 */
export const getRewards = (): Promise<RewardsOverview> => http.get<RewardsOverview>('/rewards/me');

/* ----------------------------- Notifications ----------------------------- */

/** The customer's inbox, newest first (the latest 50). Messages are created when orders move and points are credited, and by staff broadcasts. */
export const listNotifications = (): Promise<Notification[]> => http.get<Notification[]>('/notifications');

/** Marks some or all of the customer's own notifications read (or unread). */
export const markNotifications = (ids: string[] | 'all', read = true): Promise<void> => http.post<void>('/notifications/read', { ids, read });

/** In-app and email are delivered; push and SMS have no provider yet, so those switches do not change anything today. */
export const getPreferences = (): Promise<NotificationPreferences> => http.get<NotificationPreferences>('/notifications/preferences');

export const savePreferences = (p: NotificationPreferences): Promise<NotificationPreferences> => http.put<NotificationPreferences>('/notifications/preferences', p);
