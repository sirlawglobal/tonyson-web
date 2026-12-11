/**
 * Product reviews against the real API (docs/API_CONTRACT.md 3.6). Anyone can read them. Only a customer whose order containing
 * the product was DELIVERED can write one (one per product, editable). Reviews show at once.
 */
import { http } from './client';

export interface Review {
  id: string;
  productId: string;
  rating: number;
  title: string;
  body: string;
  /** "Ada O." — never a full name. */
  author: string;
  verifiedPurchase: boolean;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewSummary {
  average: number;
  count: number;
  /** Index 0 counts 1-star reviews, index 4 counts 5-star reviews. */
  breakdown: [number, number, number, number, number];
}

export interface ProductReviews {
  summary: ReviewSummary;
  items: Review[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface MyReviewState {
  canReview: boolean;
  review: (Review & { status: 'VISIBLE' | 'HIDDEN'; hiddenReason?: string }) | null;
}

export interface ReviewInput {
  rating: number;
  title: string;
  body: string;
}

export const REVIEWS_PAGE_SIZE = 5;

export const getProductReviews = (productId: string, page: number): Promise<ProductReviews> =>
  http.get<ProductReviews>(`/products/${encodeURIComponent(productId)}/reviews?page=${page}&pageSize=${REVIEWS_PAGE_SIZE}`, { auth: false }); // public: a signed-out visitor must not be sent off to refresh a session

export const getMyReview = (productId: string): Promise<MyReviewState> => http.get<MyReviewState>(`/products/${encodeURIComponent(productId)}/reviews/me`);

export const saveMyReview = (productId: string, input: ReviewInput): Promise<Review> =>
  http.put<Review>(`/products/${encodeURIComponent(productId)}/reviews`, { rating: input.rating, title: input.title.trim(), body: input.body.trim() });

export const deleteMyReview = (productId: string): Promise<void> => http.delete<void>(`/products/${encodeURIComponent(productId)}/reviews/me`);
