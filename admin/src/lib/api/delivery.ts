import type { DeliveryZone, Order, Rider, RiderInput } from '@sirlawglobal/contracts';
import { http } from './client';

export type { Rider, RiderInput };

/** Delivery zones, riders and the dispatch board all come from the real API (API_CONTRACT 4.7). */
export const listZones = (): Promise<DeliveryZone[]> => http.get<DeliveryZone[]>('/admin/delivery/zones');

export type ZoneInput = Omit<DeliveryZone, 'id'>;

export function saveZone(input: ZoneInput, id?: string): Promise<DeliveryZone> {
  return id ? http.put<DeliveryZone>(`/admin/delivery/zones/${encodeURIComponent(id)}`, input) : http.post<DeliveryZone>('/admin/delivery/zones', input);
}

export const deleteZone = (id: string): Promise<void> => http.delete<void>(`/admin/delivery/zones/${encodeURIComponent(id)}`);

/** `activeOrders` and `completedToday` are counted by the server from the orders. */
export const listRiders = (): Promise<Rider[]> => http.get<Rider[]>('/admin/delivery/riders');

export function saveRider(input: RiderInput, id?: string): Promise<Rider> {
  return id ? http.put<Rider>(`/admin/delivery/riders/${encodeURIComponent(id)}`, input) : http.post<Rider>('/admin/delivery/riders', input);
}

/** Refused (409) while the rider still has an assigned order that is not delivered. */
export const deleteRider = (id: string): Promise<void> => http.delete<void>(`/admin/delivery/riders/${encodeURIComponent(id)}`);

/** Orders that are ready for dispatch or out for delivery, oldest first. */
export const listAssignments = (): Promise<Order[]> => http.get<Order[]>('/admin/delivery/assignments');
