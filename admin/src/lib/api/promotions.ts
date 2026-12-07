/** Discount codes against the real API (API_CONTRACT 4.8). Status is computed by the server from the clock, the switch and usage. */
import { z } from 'zod';
import type { AdminDiscountCode, DiscountCodeInput, PromoStatus } from '@sirlawglobal/contracts';
import { http } from './client';

export type { PromoStatus };

/** Form values use naira for money; the API stores kobo. */
export const PromoInput = z
  .object({
    code: z.string().trim().min(3, 'At least 3 characters').max(20, 'At most 20 characters').regex(/^[A-Za-z0-9]+$/, 'Letters and numbers only'),
    type: z.enum(['PERCENT', 'FIXED']),
    value: z.coerce.number({ invalid_type_error: 'Enter a number' }).positive('Must be greater than 0'),
    minOrder: z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0, 'Cannot be negative'),
    usageLimit: z.union([z.literal(''), z.coerce.number().int().positive('Must be greater than 0')]).optional(),
    startsAt: z.string().min(1, 'Choose a start date'),
    expiresAt: z.string().min(1, 'Choose an end date'),
    active: z.boolean(),
  })
  .refine((v) => v.type !== 'PERCENT' || v.value <= 100, { path: ['value'], message: 'Percent cannot exceed 100' })
  .refine((v) => v.expiresAt >= v.startsAt, { path: ['expiresAt'], message: 'End must be on or after start' });
export type PromoInput = z.input<typeof PromoInput>;
export type PromoValues = z.output<typeof PromoInput>;

/** The Lagos calendar day (UTC+1, no daylight saving) of a timestamp, as a date input expects it. */
export const lagosDay = (iso: string | number | Date): string => new Date(new Date(iso).getTime() + 3_600_000).toISOString().slice(0, 10);

export const listPromotions = (): Promise<AdminDiscountCode[]> => http.get<AdminDiscountCode[]>('/admin/promotions');

/** Bare dates mean the whole Lagos day: the server starts a code at 00:00 and runs an end date to 23:59:59. */
function toInput(v: PromoValues): DiscountCodeInput {
  return {
    code: v.code.toUpperCase(),
    type: v.type,
    value: v.type === 'FIXED' ? Math.round(v.value * 100) : Math.round(v.value),
    minOrder: Math.round(v.minOrder * 100),
    ...(v.usageLimit === '' || v.usageLimit === undefined ? {} : { usageLimit: v.usageLimit }),
    startsAt: v.startsAt,
    expiresAt: v.expiresAt,
    active: v.active,
  };
}

/** Creates a code, or updates one. Pass the `updatedAt` the form was loaded with so a concurrent edit is refused instead of overwritten. */
export function savePromotion(values: PromoValues, id?: string, loadedUpdatedAt?: string): Promise<AdminDiscountCode> {
  const body = toInput(values);
  return id
    ? http.put<AdminDiscountCode>(`/admin/promotions/${encodeURIComponent(id)}`, body, loadedUpdatedAt ? { headers: { 'If-Match': loadedUpdatedAt } } : undefined)
    : http.post<AdminDiscountCode>('/admin/promotions', body);
}

export const setPromotionActive = (id: string, active: boolean): Promise<AdminDiscountCode> =>
  http.patch<AdminDiscountCode>(`/admin/promotions/${encodeURIComponent(id)}/active`, { active });

/** A code that was used is hidden instead of erased, so past orders keep their reference. */
export const deletePromotion = (id: string): Promise<void> => http.delete<void>(`/admin/promotions/${encodeURIComponent(id)}`);
