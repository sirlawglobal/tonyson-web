/**
 * Payments and refunds against the real API (API_CONTRACT 4.6). A refund is ASYNCHRONOUS: asking for one moves the order to
 * Refund pending, and it becomes Refunded when the payment provider confirms. A failed refund stays Refund pending and can
 * be requested again.
 */
import type { Order, Paginated, PaymentStatus, PaymentSummary, Transaction } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export type { Transaction, PaymentSummary };

export interface TxFilter {
  status?: PaymentStatus | 'ALL';
  q?: string;
}

export function listTransactions(filter: TxFilter = {}, page = 1, pageSize = 10): Promise<Paginated<Transaction>> {
  return http.get<Paginated<Transaction>>(`/admin/payments/transactions${queryString({ q: filter.q?.trim(), status: filter.status && filter.status !== 'ALL' ? filter.status : undefined, page, pageSize })}`);
}

export const getPaymentSummary = (): Promise<PaymentSummary> => http.get<PaymentSummary>('/admin/payments/summary');

/** Starts the refund of an order's payment. Sent with a fresh Idempotency-Key, so a double click cannot refund twice. */
export const refundOrder = (orderId: string, reason: string): Promise<Order> =>
  http.post<Order>(`/admin/payments/${encodeURIComponent(orderId)}/refund`, { reason }, { headers: { 'Idempotency-Key': crypto.randomUUID() } });
