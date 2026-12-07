/** Loyalty rules, referrals and the points ledger against the real API (API_CONTRACT 4.9). */
import { z } from 'zod';
import type { AdminReferral, LedgerEntry, LoyaltyRules, ReferralStatus } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export type { AdminReferral, LedgerEntry, LoyaltyRules, ReferralStatus };

export const LoyaltyRulesInput = z.object({
  pointsPerNaira: z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0, 'Cannot be negative').max(10),
  pointValueNaira: z.coerce.number({ invalid_type_error: 'Enter a number' }).positive('Must be greater than 0'),
  referralRewardPoints: z.coerce.number({ invalid_type_error: 'Enter a number' }).int('Whole points only').min(0),
  referralMinOrderNaira: z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0),
  silver: z.coerce.number({ invalid_type_error: 'Enter a number' }).int().positive(),
  gold: z.coerce.number({ invalid_type_error: 'Enter a number' }).int().positive(),
  platinum: z.coerce.number({ invalid_type_error: 'Enter a number' }).int().positive(),
})
  .refine((v) => v.silver < v.gold, { path: ['gold'], message: 'Gold must be above Silver' })
  .refine((v) => v.gold < v.platinum, { path: ['platinum'], message: 'Platinum must be above Gold' });
export type LoyaltyRulesInput = z.input<typeof LoyaltyRulesInput>;
export type LoyaltyRulesValues = z.output<typeof LoyaltyRulesInput>;

export const getLoyaltyRules = (): Promise<LoyaltyRules> => http.get<LoyaltyRules>('/admin/rewards/rules');

/**
 * Saves the rules as a new version that applies to orders placed from now on. Pass the `updatedAt` the form was loaded with:
 * if someone else saved in between, the server answers 409 instead of silently overwriting their change.
 */
export function saveLoyaltyRules(v: LoyaltyRulesValues, loadedUpdatedAt?: string): Promise<LoyaltyRules> {
  const body: LoyaltyRules = {
    pointsPerNaira: v.pointsPerNaira,
    pointValueKobo: Math.round(v.pointValueNaira * 100),
    referralRewardPoints: v.referralRewardPoints,
    referralMinOrderKobo: Math.round(v.referralMinOrderNaira * 100),
    tiers: [
      { name: 'BRONZE', minPoints: 0 },
      { name: 'SILVER', minPoints: v.silver },
      { name: 'GOLD', minPoints: v.gold },
      { name: 'PLATINUM', minPoints: v.platinum },
    ],
  };
  return http.put<LoyaltyRules>('/admin/rewards/rules', body, loadedUpdatedAt ? { headers: { 'If-Match': loadedUpdatedAt } } : undefined);
}

/* ------------------------------- Referrals ------------------------------- */
export const listReferrals = (status: ReferralStatus | 'ALL' = 'ALL'): Promise<AdminReferral[]> =>
  http.get<AdminReferral[]>(`/admin/rewards/referrals${queryString({ status })}`);

/* --------------------------------- Ledger -------------------------------- */
export const listLedger = (q = ''): Promise<LedgerEntry[]> => http.get<LedgerEntry[]>(`/admin/rewards/ledger${queryString({ q: q.trim() || undefined })}`);

export const AdjustInput = z.object({
  customerId: z.string().min(1, 'Choose a customer'),
  points: z.coerce.number({ invalid_type_error: 'Enter a number' }).int('Whole points only').refine((n) => n !== 0, 'Cannot be 0').refine((n) => Math.abs(n) <= 100000, 'Too large'),
  reason: z.string().trim().min(5, 'Give a reason (min 5 characters)').max(200),
});
export type AdjustInput = z.input<typeof AdjustInput>;
export type AdjustValues = z.output<typeof AdjustInput>;

/** Every click is a new adjustment, so it gets a fresh Idempotency-Key; a repeat of the same request cannot apply twice. A balance cannot go below zero. */
export const adjustPoints = (v: AdjustValues): Promise<LedgerEntry> => http.post<LedgerEntry>('/admin/rewards/adjustments', v, { headers: { 'Idempotency-Key': crypto.randomUUID() } });

/** Customers for the picker (up to 200 by name). */
export const listCustomerOptions = (): Promise<{ id: string; name: string }[]> => http.get<{ id: string; name: string }[]>('/admin/customers/options');
