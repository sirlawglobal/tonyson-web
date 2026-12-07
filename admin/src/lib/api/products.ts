/** Product management against the real API (API_CONTRACT 4.3). Every mutation is audited server-side. */
import type { Paginated, Product, ProductStatus } from '@sirlawglobal/contracts';
import { availableStock } from '@sirlawglobal/contracts';
import { http } from './client';

export interface AdminProductFilter {
  q?: string;
  categoryId?: string;
  status?: ProductStatus | 'ALL';
  stock?: 'ALL' | 'IN' | 'LOW' | 'OUT';
}

/** Kobo-denominated input; the form converts from naira. */
export type ProductInput = Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'reservedStock' | 'rating' | 'reviewCount'>;

/** Invariant: when a product has variants, its stock is the sum of variant stock. */
export function withDerivedStock<T extends { stock: number; variants: { stock: number }[] }>(p: T): T {
  return p.variants.length ? { ...p, stock: p.variants.reduce((s, v) => s + v.stock, 0) } : p;
}

export function stockState(p: Product): 'IN' | 'LOW' | 'OUT' {
  const a = availableStock(p);
  return a <= 0 ? 'OUT' : a <= p.lowStockThreshold ? 'LOW' : 'IN';
}

/** Builds a query string, leaving out empty values. */
export function queryString(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') sp.set(key, String(value));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function listAdminProducts(filter: AdminProductFilter = {}, page = 1, pageSize = 15): Promise<Paginated<Product>> {
  return http.get<Paginated<Product>>(`/admin/products${queryString({ q: filter.q?.trim(), categoryId: filter.categoryId, status: filter.status, stock: filter.stock, page, pageSize })}`);
}

export const getAdminProduct = (id: string): Promise<Product> => http.get<Product>(`/admin/products/${encodeURIComponent(id)}`);

export const createProduct = (input: ProductInput): Promise<Product> => http.post<Product>('/admin/products', withDerivedStock(input));

/**
 * Saves a product. Pass the `updatedAt` the form was loaded with: if someone else saved in between, the API answers
 * 409 and nothing is overwritten. Stock quantities are not changed here (use Inventory).
 */
export const updateProduct = (id: string, input: ProductInput, loadedUpdatedAt?: string): Promise<Product> =>
  http.put<Product>(`/admin/products/${encodeURIComponent(id)}`, withDerivedStock(input), loadedUpdatedAt ? { headers: { 'If-Match': loadedUpdatedAt } } : undefined);

export const setProductStatus = (id: string, status: ProductStatus): Promise<void> => http.patch<void>(`/admin/products/${encodeURIComponent(id)}/status`, { status });

/** Soft delete: the product disappears and its slug and SKU can be reused; past orders keep their reference. */
export const deleteProduct = (id: string): Promise<void> => http.delete<void>(`/admin/products/${encodeURIComponent(id)}`);

/** A DRAFT copy with a new slug and SKU and no stock. */
export const duplicateProduct = (id: string): Promise<Product> => http.post<Product>(`/admin/products/${encodeURIComponent(id)}/duplicate`);
