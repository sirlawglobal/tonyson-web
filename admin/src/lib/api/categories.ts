/** Category management against the real API (API_CONTRACT 4.3). */
import type { Category } from '@sirlawglobal/contracts';
import { http } from './client';

export interface CategoryInput {
  name: string;
  slug: string;
  emoji: string;
  tint: string;
  parentId: string | null;
}

/** All categories including subcategories; `productCount` counts products of every status. */
export const listAdminCategories = (): Promise<Category[]> => http.get<Category[]>('/admin/categories');

export const createCategory = (input: CategoryInput): Promise<Category> => http.post<Category>('/admin/categories', input);

export const updateCategory = (id: string, input: CategoryInput): Promise<Category> => http.put<Category>(`/admin/categories/${encodeURIComponent(id)}`, input);

/** 409 while the category still has products or subcategories. */
export const deleteCategory = (id: string): Promise<void> => http.delete<void>(`/admin/categories/${encodeURIComponent(id)}`);
