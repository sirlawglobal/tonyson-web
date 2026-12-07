/** Broadcasts to customers against the real API (API_CONTRACT 4.11). */
import { z } from 'zod';
import { CHANNEL_LIMIT, type NotificationAudience, type NotificationChannel, type SentNotification } from '@sirlawglobal/contracts';
import { http } from './client';

export type { SentNotification };
export { CHANNEL_LIMIT };

export const AUDIENCES = [
  { value: 'ALL', label: 'All customers' },
  { value: 'VERIFIED', label: 'Verified customers' },
  { value: 'POINTS', label: 'Customers with 500+ points' },
  { value: 'LAPSED', label: 'Lapsed (no order in 30 days)' },
  { value: 'NEW', label: 'New customers (last 30 days)' },
] as const satisfies readonly { value: NotificationAudience; label: string }[];

/** Channels that have a provider behind them. SMS and push have none yet, so the server refuses them. */
export const SENDABLE_CHANNELS: NotificationChannel[] = ['IN_APP', 'EMAIL'];

export const NotificationInput = z
  .object({
    title: z.string().trim().min(3, 'At least 3 characters').max(60, 'At most 60 characters'),
    body: z.string().trim().min(5, 'At least 5 characters').max(600),
    channel: z.enum(['PUSH', 'EMAIL', 'SMS', 'IN_APP']),
    audience: z.enum(['ALL', 'VERIFIED', 'POINTS', 'LAPSED', 'NEW']),
    when: z.enum(['NOW', 'LATER']),
    scheduleAt: z.string().optional(),
  })
  .refine((v) => SENDABLE_CHANNELS.includes(v.channel), { path: ['channel'], message: 'SMS and push are not set up yet. Choose in-app or email.' })
  .refine((v) => v.body.length <= CHANNEL_LIMIT[v.channel], { path: ['body'], message: 'Message is too long for this channel' })
  .refine((v) => v.when === 'NOW' || !!v.scheduleAt, { path: ['scheduleAt'], message: 'Choose when to send' })
  .refine((v) => v.when === 'NOW' || !v.scheduleAt || new Date(v.scheduleAt).getTime() > Date.now(), { path: ['scheduleAt'], message: 'Pick a time in the future' });
export type NotificationInput = z.input<typeof NotificationInput>;

/** How many customers the audience reaches right now, after opt-outs for the channel (a count query on the server). */
export const estimateRecipients = (audience: NotificationAudience, channel?: NotificationChannel): Promise<{ recipients: number }> =>
  http.get<{ recipients: number }>(`/admin/notifications/audience-estimate?audience=${audience}${channel ? `&channel=${channel}` : ''}`);

export const listSentNotifications = (): Promise<SentNotification[]> => http.get<SentNotification[]>('/admin/notifications');

/** "Send at" comes from a datetime-local box (the browser's local time); the server wants an absolute instant. */
export const sendNotification = (v: z.output<typeof NotificationInput>): Promise<SentNotification> =>
  http.post<SentNotification>('/admin/notifications', { ...v, scheduleAt: v.when === 'LATER' && v.scheduleAt ? new Date(v.scheduleAt).toISOString() : undefined });
