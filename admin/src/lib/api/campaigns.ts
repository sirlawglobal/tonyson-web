import { z } from 'zod';
import { CAMPAIGN_TRANSITIONS, type Banner, type Campaign } from '@sirlawglobal/contracts';
import { http } from './client';

export type CampaignStatus = Campaign['status'];
/** Allowed status moves (the server enforces the same table). */
export { CAMPAIGN_TRANSITIONS };

export const CampaignInput = z
  .object({
    name: z.string().trim().min(3, 'At least 3 characters').max(80),
    channel: z.enum(['PUSH', 'EMAIL', 'SMS', 'IN_APP']),
    startsAt: z.string().min(1, 'Choose a start date'),
    endsAt: z.string().min(1, 'Choose an end date'),
  })
  .refine((v) => v.endsAt >= v.startsAt, { path: ['endsAt'], message: 'End must be on or after start' });
export type CampaignInput = z.input<typeof CampaignInput>;

/** Campaigns against the real API (API_CONTRACT 4.10). `reach` stays 0 until messages are really delivered. */
export const listCampaigns = (): Promise<Campaign[]> => http.get<Campaign[]>('/admin/campaigns');

/**
 * Creates (no id) or updates a campaign. The dates are plain days (yyyy-mm-dd): the server reads them as whole Lagos days.
 * Pass the campaign's `updatedAt` when editing so a concurrent change is a 409 instead of a silent overwrite.
 */
export function saveCampaign(v: z.output<typeof CampaignInput>, id?: string, loadedUpdatedAt?: string): Promise<Campaign> {
  const body = { name: v.name, channel: v.channel, startsAt: v.startsAt, endsAt: v.endsAt };
  return id
    ? http.put<Campaign>(`/admin/campaigns/${encodeURIComponent(id)}`, body, loadedUpdatedAt ? { headers: { 'If-Match': loadedUpdatedAt } } : undefined)
    : http.post<Campaign>('/admin/campaigns', body);
}

export const setCampaignStatus = (id: string, status: CampaignStatus): Promise<Campaign> => http.post<Campaign>(`/admin/campaigns/${encodeURIComponent(id)}/status`, { status });

export const deleteCampaign = (id: string): Promise<void> => http.delete<void>(`/admin/campaigns/${encodeURIComponent(id)}`);

/* --------------------------------- Banners -------------------------------- */
export const GRADIENT_PRESETS = [
  { name: 'Forest', value: 'linear-gradient(120deg,#14532d 0%,#16a34a 55%,#86efac 100%)' },
  { name: 'Sunset', value: 'linear-gradient(120deg,#7c2d12 0%,#ea580c 55%,#fdba74 100%)' },
  { name: 'Indigo', value: 'linear-gradient(120deg,#312e81 0%,#6366f1 55%,#c7d2fe 100%)' },
  { name: 'Berry', value: 'linear-gradient(120deg,#831843 0%,#db2777 55%,#fbcfe8 100%)' },
  { name: 'Ocean', value: 'linear-gradient(120deg,#0c4a6e 0%,#0284c7 55%,#bae6fd 100%)' },
] as const;

export const BannerInput = z.object({
  eyebrow: z.string().trim().min(2, 'Required').max(40),
  title: z.string().trim().min(5, 'At least 5 characters').max(70),
  subtitle: z.string().trim().min(5, 'At least 5 characters').max(140),
  cta: z.string().trim().min(2, 'Required').max(24),
  href: z.string().trim().regex(/^\/[^\s]*$/, 'Use a store path starting with /'),
  gradient: z.string().min(1),
  emoji: z.string().trim().min(1, 'Pick an emoji').max(8),
  endsAt: z.string().optional(),
});
export type BannerInput = z.input<typeof BannerInput>;

/** Banners come from the real API (API_CONTRACT 4.10). */
export const listBanners = (): Promise<Banner[]> => http.get<Banner[]>('/admin/banners');

/**
 * Creates (no id) or updates a banner. `endsAt` from the date input (yyyy-mm-dd) means "through the end of that day".
 * Pass the banner's `updatedAt` when editing so a concurrent change is a 409 instead of a silent overwrite.
 */
export function saveBanner(v: z.output<typeof BannerInput>, id?: string, loadedUpdatedAt?: string): Promise<Banner> {
  const endsAt = v.endsAt ? new Date(`${v.endsAt}T23:59:59.000Z`).toISOString() : undefined;
  const body = { ...v, endsAt };
  return id
    ? http.put<Banner>(`/admin/banners/${encodeURIComponent(id)}`, body, loadedUpdatedAt ? { headers: { 'If-Match': loadedUpdatedAt } } : undefined)
    : http.post<Banner>('/admin/banners', body);
}

export const moveBanner = (id: string, direction: -1 | 1): Promise<Banner[]> => http.post<Banner[]>(`/admin/banners/${encodeURIComponent(id)}/move`, { direction });

export const deleteBanner = (id: string): Promise<void> => http.delete<void>(`/admin/banners/${encodeURIComponent(id)}`);
