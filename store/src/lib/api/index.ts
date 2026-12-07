/**
 * API seam. Components only talk to these functions.
 *
 * Catalogue, banners, delivery zones, the store config, cart pricing and promo codes all come from the real API
 * (API_CONTRACT section 3). Account-side calls (addresses, orders, payments) live in ./account.
 */
import {
  type Banner,
  type CartItem,
  type CartSummary,
  type Category,
  type DeliveryZone,
  type Paginated,
  type Product,
  type ProductFilter,
} from '@sirlawglobal/contracts';
import { ApiError, http } from './client';

/** Builds a query string, leaving out empty values and `false` flags (the API treats an explicit false as "not set"). */
function query(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '' || value === false) continue;
    sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** What GET /config returns: the few settings the storefront may see. */
export interface StoreConfig {
  storeName: string;
  freeDeliveryThreshold: number;
  maintenanceMode: boolean;
  supportEmail: string;
  supportPhone: string;
  paymentProvider: 'PAYSTACK' | 'FLUTTERWAVE';
  /** True only on development/test servers: the checkout then offers test buttons instead of a real payment. */
  paymentSimulator: boolean;
}

export const getConfig = (): Promise<StoreConfig> => http.get<StoreConfig>('/config', { auth: false });

export const getCategories = (): Promise<Category[]> => http.get<Category[]>('/categories', { auth: false });

export const getBanners = (): Promise<Banner[]> => http.get<Banner[]>('/banners', { auth: false });

export const getDeliveryZones = (): Promise<DeliveryZone[]> => http.get<DeliveryZone[]>('/delivery-zones', { auth: false });

export interface ProductList extends Paginated<Product> {
  /** Price range (kobo) of the result set before price filters, for the slider bounds. */
  priceBounds: { min: number; max: number };
}

export function listProducts(filter: Partial<ProductFilter> = {}): Promise<ProductList> {
  const { q, categorySlug, minPrice, maxPrice, inStock, onPromotion, featured, bestSeller, sort, page, pageSize } = filter;
  return http.get<ProductList>(`/products${query({ q: q?.trim(), categorySlug, minPrice, maxPrice, inStock, onPromotion, featured, bestSeller, sort, page, pageSize })}`, { auth: false });
}

export interface Suggestion {
  type: 'product' | 'category';
  label: string;
  href: string;
  image?: string;
  price?: number;
}

/** Typeahead for the header search box. */
export async function getSuggestions(q: string): Promise<Suggestion[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  return http.get<Suggestion[]>(`/products/suggestions${query({ q: term })}`, { auth: false });
}

/** The product, or null when there is no active product with this slug (the page shows its not-found state). */
export async function getProductBySlug(slug: string): Promise<Product | null> {
  try {
    return await http.get<Product>(`/products/${encodeURIComponent(slug)}`, { auth: false });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export const getRelatedProducts = (productId: string, limit = 6): Promise<Product[]> =>
  http.get<Product[]>(`/products/${encodeURIComponent(productId)}/related${query({ limit })}`, { auth: false });

export async function getProductsByIds(ids: string[]): Promise<Product[]> {
  if (ids.length === 0) return [];
  return http.get<Product[]>(`/products/by-ids${query({ ids: ids.slice(0, 50).join(',') })}`, { auth: false });
}

/* ---------------------------------- cart pricing ---------------------------------- */

/**
 * POST /cart/price. The server decides every price: sold-out or removed items drop out, quantities are capped to what
 * is available, the promo code (if usable) is applied, and delivery is the zone's fee or free over the threshold.
 */
export const priceCart = (items: CartItem[], promoCode?: string, zoneId?: string): Promise<CartSummary> =>
  http.post<CartSummary>('/cart/price', { items, ...(promoCode ? { promoCode } : {}), ...(zoneId ? { zoneId } : {}) }, { auth: false });

/** Checks a promo code against the current subtotal. Always resolves; `message` is safe to show the shopper. */
export const validatePromo = (code: string, subtotal: number): Promise<{ valid: boolean; message: string }> =>
  http.post<{ valid: boolean; message: string }>('/promotions/validate', { code: code.trim(), subtotal }, { auth: false });
