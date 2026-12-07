import type { Analytics } from '@sirlawglobal/contracts';
import { http } from './client';

export type { Analytics, Ranked } from '@sirlawglobal/contracts';

/** Real figures from the orders (API_CONTRACT 4.12): paid orders that still stand, by Lagos day. */
export const getAnalytics = (days: 7 | 30): Promise<Analytics> => http.get<Analytics>(`/admin/analytics?days=${days}`);
