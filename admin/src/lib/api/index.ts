/**
 * API seam. Components call these functions; every one is an HTTP call to the Tonyson API
 * (shapes come from @sirlawglobal/contracts). Section modules live beside this file.
 */
import type { DashboardSummary, Paginated, Product, SalesPoint } from '@sirlawglobal/contracts';
import { availableStock } from '@sirlawglobal/contracts';
import { ApiError, http } from './client';

export { ApiError };
export type { DashboardSummary };

/* ------------------------------- Dashboard ------------------------------- */

/** Sales (paid orders that still stand), the order pipeline, customers, and the last 30 days against the 30 before. */
export const getDashboardSummary = (): Promise<DashboardSummary> => http.get<DashboardSummary>('/admin/dashboard/summary');

/** One point per Lagos day, empty days as zero. */
export const getSalesSeries = (days = 30): Promise<SalesPoint[]> => http.get<SalesPoint[]>(`/admin/dashboard/sales-series?days=${days}`);

/**
 * Products at or below their low-stock threshold, fewest first (up to 12), from the real inventory.
 * Roles without inventory access see an empty panel rather than an error.
 */
export async function getLowStock(): Promise<Product[]> {
  try {
    const page = await http.get<Paginated<Product>>('/admin/inventory?stock=LOW&pageSize=12');
    return page.items.filter((p) => p.status === 'ACTIVE').sort((a, b) => availableStock(a) - availableStock(b));
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) return [];
    throw e;
  }
}

/* --------------------------------- Orders -------------------------------- */
export { listOrders, type OrderFilter } from './orders';

export const productAvailable = availableStock;
