'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { toast } from 'sonner';
import { deleteReview, listReviews, setReviewHidden, type AdminReview, type ReviewStatus } from '@/lib/api/reviews';
import { useRole } from '@/lib/role-context';
import { RequirePermission } from '@/components/shell';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, type Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn, formatDate } from '@/lib/utils';

const PAGE_SIZE = 15;

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => <Star key={i} className={cn('h-3.5 w-3.5', i < value ? 'fill-warning text-warning' : 'text-border')} aria-hidden />)}
    </span>
  );
}

function Reviews() {
  const { can } = useRole();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ReviewStatus | 'ALL'>('ALL');
  const [rating, setRating] = useState<number | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [hiding, setHiding] = useState<AdminReview | null>(null);
  const [reason, setReason] = useState('');
  const [removing, setRemoving] = useState<AdminReview | null>(null);

  const list = useQuery({
    queryKey: ['reviews', { search, status, rating, page }],
    queryFn: () => listReviews({ q: search, status, rating }, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['reviews'] });
    qc.invalidateQueries({ queryKey: ['products'] }); // a product's rating and review count follow its reviews
    qc.invalidateQueries({ queryKey: ['audit'] });
  };
  const visibility = useMutation({
    mutationFn: (v: { id: string; hidden: boolean; reason?: string }) => setReviewHidden(v.id, v.hidden, v.reason),
    onSuccess: (r) => {
      toast.success(r.status === 'HIDDEN' ? 'Review hidden' : 'Review shown', { description: r.status === 'HIDDEN' ? 'It is off the shop and out of the product rating.' : 'It is back on the shop and in the product rating.' });
      setHiding(null);
      setReason('');
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteReview(id),
    onSuccess: () => {
      toast.success('Review deleted');
      setRemoving(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const canModerate = can('products.write');
  const columns: Column<AdminReview>[] = [
    { key: 'product', header: 'Product', cell: (r) => <span className="font-medium">{r.productName}</span> },
    { key: 'rating', header: 'Rating', cell: (r) => <Stars value={r.rating} /> },
    {
      key: 'review',
      header: 'Review',
      cell: (r) => (
        <div className="max-w-md">
          {r.title && <p className="font-medium">{r.title}</p>}
          {r.body ? <p className="line-clamp-3 text-sm text-muted-foreground">{r.body}</p> : !r.title && <p className="text-sm text-muted-foreground">No text, stars only.</p>}
          {r.status === 'HIDDEN' && r.hiddenReason && <p className="mt-1 text-xs text-danger">Hidden: {r.hiddenReason}</p>}
        </div>
      ),
    },
    { key: 'customer', header: 'Customer', hideOnMobile: true, cell: (r) => (<div><p>{r.customerName}</p><p className="text-xs text-muted-foreground">Order {r.orderNumber}</p></div>) },
    { key: 'date', header: 'Date', hideOnMobile: true, sortValue: (r) => r.createdAt, cell: (r) => (<span>{formatDate(r.createdAt)}{r.edited && <span className="text-xs text-muted-foreground"> (edited)</span>}</span>) },
    { key: 'status', header: 'Status', cell: (r) => <Badge variant={r.status === 'VISIBLE' ? 'success' : 'danger'}>{r.status === 'VISIBLE' ? 'Showing' : 'Hidden'}</Badge> },
    ...(canModerate
      ? [{
          key: 'actions',
          header: 'Actions',
          align: 'right' as const,
          cell: (r: AdminReview) => (
            <div className="flex justify-end gap-2">
              {r.status === 'VISIBLE'
                ? <Button size="sm" variant="outline" onClick={() => { setReason(''); setHiding(r); }}>Hide</Button>
                : <Button size="sm" variant="outline" disabled={visibility.isPending} onClick={() => visibility.mutate({ id: r.id, hidden: false })}>Show</Button>}
              <Button size="sm" variant="outline" onClick={() => setRemoving(r)}>Delete</Button>
            </div>
          ),
        }]
      : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Reviews" description="What customers say about the products they bought. Reviews go live at once; hide or delete the ones that break the rules." />
      <Card>
        <div className="flex flex-wrap items-end gap-3 p-3">
          <div className="w-full sm:w-64">
            <label htmlFor="rv-search" className="mb-1 block text-xs font-medium">Search</label>
            <Input id="rv-search" type="search" placeholder="Product, customer or words" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          <div className="w-full sm:w-40">
            <label htmlFor="rv-status" className="mb-1 block text-xs font-medium">Status</label>
            <Select id="rv-status" value={status} onChange={(e) => { setStatus(e.target.value as ReviewStatus | 'ALL'); setPage(1); }}>
              <option value="ALL">All</option>
              <option value="VISIBLE">Showing</option>
              <option value="HIDDEN">Hidden</option>
            </Select>
          </div>
          <div className="w-full sm:w-40">
            <label htmlFor="rv-rating" className="mb-1 block text-xs font-medium">Stars</label>
            <Select id="rv-rating" value={String(rating)} onChange={(e) => { setRating(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value)); setPage(1); }}>
              <option value="ALL">Any</option>
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'star' : 'stars'}</option>)}
            </Select>
          </div>
        </div>
        <DataTable
          caption="Reviews"
          columns={columns}
          rows={list.data?.items}
          rowKey={(r) => r.id}
          loading={list.isLoading}
          error={list.error}
          onRetry={() => list.refetch()}
          skeletonRows={PAGE_SIZE}
          emptyTitle="No reviews found"
          emptyDescription="Reviews appear here once customers rate products they have received."
        />
        {list.data && !list.error && (
          <Pagination page={list.data.page} totalPages={list.data.totalPages} total={list.data.total} pageSize={list.data.pageSize} onPageChange={setPage} disabled={list.isFetching} />
        )}
      </Card>

      <Dialog
        open={!!hiding}
        onClose={() => setHiding(null)}
        title="Hide this review?"
        description={hiding ? `${hiding.customerName}'s ${hiding.rating}-star review of ${hiding.productName} will leave the shop and the product's rating. Their account is not affected, and you can show it again.` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setHiding(null)}>Cancel</Button>
            <Button disabled={visibility.isPending} onClick={() => hiding && visibility.mutate({ id: hiding.id, hidden: true, reason: reason.trim() || undefined })}>{visibility.isPending ? 'Hiding…' : 'Hide review'}</Button>
          </>
        }
      >
        <Field label="Reason (optional, kept in the audit log)" htmlFor="rv-reason">
          <Textarea id="rv-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Dialog>

      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Delete this review?"
        description={removing ? `${removing.customerName}'s review of ${removing.productName} is removed for good. They can write a new one. To keep it but take it off the shop, hide it instead.` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>{remove.isPending ? 'Deleting…' : 'Delete review'}</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">This cannot be undone. The product rating is recalculated straight away.</p>
      </Dialog>
    </div>
  );
}

export default function ReviewsPage() {
  return (
    <RequirePermission permission="products.read">
      <Reviews />
    </RequirePermission>
  );
}
