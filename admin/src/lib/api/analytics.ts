import type { Analytics } from '@sirlawglobal/contracts';
import { http } from './client';

export type { Analytics, Ranked } from '@sirlawglobal/contracts';

/** Real figures from the orders (API_CONTRACT 4.12): paid orders that still stand, by Lagos day. */
export const getAnalytics = (days: 7 | 30): Promise<Analytics> => http.get<Analytics>(`/admin/analytics?days=${days}`);

export interface ProfitProduct { key: string; label: string; units: number; sales: number; cost: number; profit: number; marginPct: number }
export interface ProfitReport {
  days: number;
  sales: number;
  cost: number;
  profit: number;
  marginPct: number;
  profitDeltaPct: number;
  uncostedSales: number;
  coveragePct: number;
  discounts: number;
  series: { date: string; sales: number; profit: number }[];
  topProducts: ProfitProduct[];
  belowCost: ProfitProduct[];
}

/** Profit on item sales, from the cost recorded at each sale. Needs analytics.view AND products.cost.read. */
export const getProfit = (days: 7 | 30): Promise<ProfitReport> => http.get<ProfitReport>(`/admin/analytics/profit?days=${days}`);
