/** Stock levels and adjustments against the real API (API_CONTRACT 4.4). */
import type { AdjustStockInput, InventoryCounts, Paginated, Product, StockMovement } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export type { StockMovement } from '@sirlawglobal/contracts';

export interface InventoryFilter {
  q?: string;
  categoryId?: string;
  stock?: 'ALL' | 'LOW' | 'OUT';
}

export function listInventory(filter: InventoryFilter = {}, page = 1, pageSize = 15): Promise<Paginated<Product>> {
  return http.get<Paginated<Product>>(`/admin/inventory${queryString({ q: filter.q?.trim(), categoryId: filter.categoryId, stock: filter.stock, page, pageSize })}`);
}

export const inventoryCounts = (): Promise<InventoryCounts> => http.get<InventoryCounts>('/admin/inventory/counts');

export type AdjustInput = AdjustStockInput;

/**
 * Changes stock. Every click is a new operation, so it gets a fresh Idempotency-Key; the API applies a key only once,
 * which makes a network retry of the very same request safe.
 */
export const adjustStock = (input: AdjustInput): Promise<StockMovement> =>
  http.post<StockMovement>('/admin/inventory/adjustments', input, { headers: { 'Idempotency-Key': crypto.randomUUID() } });

export const listMovements = (page = 1, pageSize = 15, q?: string): Promise<Paginated<StockMovement>> =>
  http.get<Paginated<StockMovement>>(`/admin/inventory/movements${queryString({ q: q?.trim(), page, pageSize })}`);
