/**
 * Orders against the real API (API_CONTRACT 4.2). The server enforces the state machine and writes the audit entry;
 * staff cannot set payment or refund states by hand (those come from the payment path).
 * Rider assignment (PUT /admin/orders/:id/rider) is real too: an order needs an assigned, on-duty rider who covers its zone before it can go out.
 */
import type { Order, OrderStatus, Paginated } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export interface OrderFilter {
  status?: OrderStatus | 'ALL';
  q?: string;
}

export function listOrders(filter: OrderFilter = {}, page = 1, pageSize = 10): Promise<Paginated<Order>> {
  return http.get<Paginated<Order>>(`/admin/orders${queryString({ q: filter.q?.trim(), status: filter.status && filter.status !== 'ALL' ? filter.status : undefined, page, pageSize })}`);
}

export const getOrder = (id: string): Promise<Order> => http.get<Order>(`/admin/orders/${encodeURIComponent(id)}`);

/** The fulfilment steps staff may set. The server refuses a step out of order with INVALID_TRANSITION. */
export const STAFF_STEPS: OrderStatus[] = ['CONFIRMED', 'PROCESSING', 'PACKED', 'READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED'];

export const updateOrderStatus = (id: string, status: OrderStatus, note?: string): Promise<Order> =>
  http.post<Order>(`/admin/orders/${encodeURIComponent(id)}/status`, { status, ...(note ? { note } : {}) });

export const cancelOrder = (id: string, reason: string): Promise<Order> => http.post<Order>(`/admin/orders/${encodeURIComponent(id)}/cancel`, { reason });

/**
 * Assigns a rider to an order, or takes the rider off (`null`). Allowed from PACKED until delivered. The server refuses (409) a
 * rider who is off duty or does not cover the order's zone, and an order already on the road cannot be left without a rider.
 */
export const assignRider = (orderId: string, riderId: string | null): Promise<Order> => http.put<Order>(`/admin/orders/${encodeURIComponent(orderId)}/rider`, { riderId });
