/** Review moderation against the real API (docs/API_CONTRACT.md 4.21). Reviews show at once; staff can hide or delete them. */
import type { Paginated } from '@sirlawglobal/contracts';
import { http } from './client';
import { queryString } from './products';

export type ReviewStatus = 'VISIBLE' | 'HIDDEN';

export interface AdminReview {
  id: string;
  productId: string;
  productName: string;
  customerId: string;
  customerName: string;
  orderNumber: string;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  hiddenReason?: string;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewFilter {
  q?: string;
  status?: ReviewStatus | 'ALL';
  rating?: number | 'ALL';
}

export function listReviews(filter: ReviewFilter = {}, page = 1, pageSize = 15): Promise<Paginated<AdminReview>> {
  return http.get<Paginated<AdminReview>>(
    `/admin/reviews${queryString({
      q: filter.q?.trim(),
      status: filter.status && filter.status !== 'ALL' ? filter.status : undefined,
      rating: filter.rating && filter.rating !== 'ALL' ? filter.rating : undefined,
      page,
      pageSize,
    })}`,
  );
}

/** Hiding takes the review off the shop and out of the product's rating; showing brings it back. */
export const setReviewHidden = (id: string, hidden: boolean, reason?: string): Promise<AdminReview> =>
  http.put<AdminReview>(`/admin/reviews/${encodeURIComponent(id)}/visibility`, { hidden, ...(reason ? { reason } : {}) });

export const deleteReview = (id: string): Promise<void> => http.delete<void>(`/admin/reviews/${encodeURIComponent(id)}`);
