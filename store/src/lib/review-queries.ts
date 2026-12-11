'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as reviews from '@/lib/api/reviews';

export const useProductReviews = (productId: string, page: number) =>
  useQuery({ queryKey: ['reviews', productId, page], queryFn: () => reviews.getProductReviews(productId, page) });

/** What the signed-in customer may do on this product. Only asked when someone is signed in. */
export const useMyReview = (productId: string, signedIn: boolean) =>
  useQuery({ queryKey: ['my-review', productId], queryFn: () => reviews.getMyReview(productId), enabled: signedIn });

/** Saving or deleting a review also changes the product's rating and count, so those are refreshed with it. */
export function useReviewMutations(productId: string) {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['reviews', productId] });
    qc.invalidateQueries({ queryKey: ['my-review', productId] });
    qc.invalidateQueries({ queryKey: ['product'] });
    qc.invalidateQueries({ queryKey: ['products'] });
  };
  return {
    save: useMutation({ mutationFn: (input: reviews.ReviewInput) => reviews.saveMyReview(productId, input), onSuccess: refresh }),
    remove: useMutation({ mutationFn: () => reviews.deleteMyReview(productId), onSuccess: refresh }),
  };
}
