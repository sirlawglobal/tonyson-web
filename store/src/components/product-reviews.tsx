'use client';

import * as React from 'react';
import Link from 'next/link';
import { BadgeCheck, Star } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { ApiError, errorMessage } from '@/lib/api/client';
import type { Review } from '@/lib/api/reviews';
import { useAuth } from '@/lib/auth';
import { useMyReview, useProductReviews, useReviewMutations } from '@/lib/review-queries';
import { cn } from '@/lib/utils';

const LABELS = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
const when = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn('inline-flex', className)} role="img" aria-label={`${value} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => <Star key={i} className={cn('h-4 w-4', i < Math.round(value) ? 'fill-gold text-gold' : 'text-border')} aria-hidden />)}
    </span>
  );
}

/** Five buttons that behave as one radio group: arrow keys move, the chosen star and everything below it are filled. */
function StarPicker({ value, onChange, invalid }: { value: number; onChange: (n: number) => void; invalid?: boolean }) {
  const [hover, setHover] = React.useState(0);
  const shown = hover || value;
  return (
    <div>
      <div role="radiogroup" aria-label="Your rating" aria-invalid={invalid || undefined} className="flex gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} ${n === 1 ? 'star' : 'stars'}, ${LABELS[n - 1]}`}
            tabIndex={value === n || (!value && n === 1) ? 0 : -1}
            onMouseEnter={() => setHover(n)}
            onClick={() => onChange(n)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(5, (value || 0) + 1)); }
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(1, (value || 2) - 1)); }
            }}
            className="rounded-md p-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <Star className={cn('h-8 w-8 transition-colors', n <= shown ? 'fill-gold text-gold' : 'text-border')} aria-hidden />
          </button>
        ))}
      </div>
      <p className="mt-1 h-5 text-sm text-muted-foreground" aria-live="polite">{shown ? LABELS[shown - 1] : ''}</p>
    </div>
  );
}

function ReviewForm({ productId, existing, onDone }: { productId: string; existing?: Review | null; onDone: () => void }) {
  const { save, remove } = useReviewMutations(productId);
  const [rating, setRating] = React.useState(existing?.rating ?? 0);
  const [title, setTitle] = React.useState(existing?.title ?? '');
  const [body, setBody] = React.useState(existing?.body ?? '');
  const [error, setError] = React.useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) { setError('Choose a star rating.'); return; }
    setError('');
    save.mutate(
      { rating, title, body },
      {
        onSuccess: () => { toast.success(existing ? 'Review updated' : 'Thanks for your review'); onDone(); },
        onError: (err) => setError(err instanceof ApiError && err.status === 403 ? 'You can review a product once it has been delivered to you.' : errorMessage(err)),
      },
    );
  };

  const field = 'w-full rounded-xl border border-border bg-surface px-4 py-3 text-base text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15';
  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-border bg-surface p-4 md:p-5" aria-label={existing ? 'Edit your review' : 'Write a review'}>
      <h3 className="font-display text-lg font-bold">{existing ? 'Your review' : 'Write a review'}</h3>
      <StarPicker value={rating} onChange={(n) => { setRating(n); setError(''); }} invalid={!!error && !rating} />
      <div>
        <label htmlFor="review-title" className="mb-1 block text-sm font-semibold">Headline <span className="font-normal text-muted-foreground">(optional)</span></label>
        <input id="review-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Sum it up in a few words" className={cn(field, 'h-12 py-0')} />
      </div>
      <div>
        <label htmlFor="review-body" className="mb-1 block text-sm font-semibold">Your review <span className="font-normal text-muted-foreground">(optional)</span></label>
        <textarea id="review-body" value={body} maxLength={1000} rows={4} onChange={(e) => setBody(e.target.value)} placeholder="What did you like or dislike? How was the quality?" className={field} />
        <p className="mt-1 text-right text-xs text-muted-foreground">{body.length}/1000</p>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : existing ? 'Save changes' : 'Post review'}</Button>
        {existing && <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>}
        {existing && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-danger"
            disabled={remove.isPending}
            onClick={() => {
              if (!window.confirm('Delete your review? You can write a new one afterwards.')) return;
              remove.mutate(undefined, { onSuccess: () => { toast.success('Review deleted'); onDone(); }, onError: (err) => setError(errorMessage(err)) });
            }}
          >
            Delete review
          </Button>
        )}
      </div>
    </form>
  );
}

function ReviewItem({ r, mine }: { r: Review; mine?: boolean }) {
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars value={r.rating} />
        {r.title && <p className="font-semibold">{r.title}</p>}
      </div>
      {r.body && <p className="mt-2 whitespace-pre-line leading-relaxed text-muted-foreground">{r.body}</p>}
      <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{mine ? 'You' : r.author}</span>
        {r.verifiedPurchase && <span className="inline-flex items-center gap-1 text-brand"><BadgeCheck className="h-3.5 w-3.5" aria-hidden />Verified purchase</span>}
        <span>{when(r.createdAt)}{r.edited ? ' (edited)' : ''}</span>
      </p>
    </li>
  );
}

/** The Reviews tab of a product page: the star summary, the reviews, and the form for a customer who bought the product. */
export function ProductReviews({ productId }: { productId: string }) {
  const { user, ready } = useAuth();
  const [page, setPage] = React.useState(1);
  const [editing, setEditing] = React.useState(false);
  const list = useProductReviews(productId, page);
  const mine = useMyReview(productId, !!user);

  const my = mine.data?.review ?? null;
  const summary = list.data?.summary;

  let panel: React.ReactNode = null;
  if (ready && !user) {
    panel = (
      <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">
        Bought this product? <Link href={`/login?next=${encodeURIComponent(typeof window !== 'undefined' ? window.location.pathname + '#reviews' : '/')}`} className="font-semibold text-brand underline-offset-2 hover:underline">Sign in</Link> to share your review.
      </p>
    );
  } else if (user && mine.isLoading) {
    panel = <Skeleton className="h-16 w-full rounded-2xl" />;
  } else if (user && mine.data) {
    if (editing || (mine.data.canReview && !my)) panel = <ReviewForm productId={productId} existing={my} onDone={() => setEditing(false)} />;
    else if (my) {
      panel = (
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold">Your review</h3>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>
          </div>
          {my.status === 'HIDDEN' && <p className="mt-2 rounded-xl bg-accent-soft p-3 text-sm text-accent">This review is not showing on the shop at the moment. You can still edit or delete it.</p>}
          <ul><ReviewItem r={my} mine /></ul>
        </div>
      );
    } else {
      panel = <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">Reviews come from customers who have received this product. Once it is delivered to you, you can rate it here.</p>;
    }
  }

  return (
    <div id="reviews" className="space-y-6">
      {list.isError ? (
        <ErrorState message="We could not load the reviews." onRetry={() => list.refetch()} />
      ) : (
        <div className="flex flex-wrap items-center gap-6">
          {list.isLoading ? (
            <Skeleton className="h-24 w-full max-w-sm" />
          ) : summary && summary.count > 0 ? (
            <>
              <div className="text-center">
                <p className="font-display text-5xl font-extrabold">{summary.average.toFixed(1)}</p>
                <Stars value={summary.average} className="mt-1 justify-center" />
                <p className="mt-1 text-xs text-muted-foreground">{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</p>
              </div>
              <ul className="min-w-[14rem] flex-1 space-y-1 text-xs" aria-label="Reviews by star rating">
                {[5, 4, 3, 2, 1].map((n) => {
                  const c = summary.breakdown[n - 1] ?? 0;
                  return (
                    <li key={n} className="flex items-center gap-2">
                      <span className="w-12 shrink-0 whitespace-nowrap text-muted-foreground">{n} {n === 1 ? 'star' : 'stars'}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-gold" style={{ width: `${(c / summary.count) * 100}%` }} /></span>
                      <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">{c}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No reviews yet. Be the first to share what you think.</p>
          )}
        </div>
      )}

      {panel}

      {list.data && list.data.items.some((r) => r.id !== my?.id) && (
        <>
          <ul className="divide-y divide-border border-y border-border">
            {list.data.items.filter((r) => r.id !== my?.id).map((r) => <ReviewItem key={r.id} r={r} />)}
          </ul>
          {list.data.totalPages > 1 && (
            <nav aria-label="Review pages" className="flex items-center justify-between gap-3">
              <Button variant="outline" size="sm" disabled={list.data.page <= 1} onClick={() => setPage(list.data.page - 1)}>Newer</Button>
              <span className="text-sm text-muted-foreground">Page {list.data.page} of {list.data.totalPages}</span>
              <Button variant="outline" size="sm" disabled={list.data.page >= list.data.totalPages} onClick={() => setPage(list.data.page + 1)}>Older</Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
