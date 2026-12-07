/** Store settings against the real API (API_CONTRACT 4.13). Needs the settings.manage permission (Super Admin). */
import type { StoreSettings } from '@sirlawglobal/contracts';
import { http } from './client';

export type { StoreSettings } from '@sirlawglobal/contracts';

export const getSettings = (): Promise<StoreSettings> => http.get<StoreSettings>('/admin/settings');

/**
 * Saves all settings. The `updatedAt` that came with them is sent as `If-Match`: if someone else saved in the
 * meantime the API answers 409 (VERSION_CONFLICT) instead of overwriting their change.
 */
export const saveSettings = (next: StoreSettings): Promise<StoreSettings> => {
  const { updatedAt, ...body } = next;
  return http.put<StoreSettings>('/admin/settings', body, updatedAt ? { headers: { 'If-Match': updatedAt } } : undefined);
};
