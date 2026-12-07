/** Customers against the real API (API_CONTRACT 4.5). Reward points and referrals arrive with the rewards phase. */
import type { CustomerRow, Order, Paginated } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export type { CustomerRow };

export function listCustomerRows(q = '', page = 1, pageSize = 15): Promise<Paginated<CustomerRow>> {
  return http.get<Paginated<CustomerRow>>(`/admin/customers${queryString({ q: q.trim(), page, pageSize })}`);
}

export interface CustomerDetail {
  customer: CustomerRow;
  /** The customer's latest 100 orders, newest first. */
  orders: Order[];
}

export const getCustomer = (id: string): Promise<CustomerDetail> => http.get<CustomerDetail>(`/admin/customers/${encodeURIComponent(id)}`);

/** Needs `staff.manage`. A suspended customer is refused on every store request, so cannot order. */
export const setCustomerSuspended = (id: string, suspended: boolean): Promise<CustomerRow> =>
  http.patch<CustomerRow>(`/admin/customers/${encodeURIComponent(id)}/suspension`, { suspended });
