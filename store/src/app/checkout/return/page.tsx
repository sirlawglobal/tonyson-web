'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Check, Clock, X } from 'lucide-react';
import { toast } from 'sonner';
import { formatNaira } from '@sirlawglobal/contracts';
import { Confetti } from '@/components/confetti';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { useVerifyPayment } from '@/lib/account-queries';
import { getMyOrder, retryPayment, simulatePayment } from '@/lib/api/account';
import { ApiError } from '@/lib/api/client';
import { useRequireAuth } from '@/lib/auth';
import { goToPayment } from '@/lib/payment-redirect';
import { useConfig } from '@/lib/queries';

function Badge({ tone, children }: { tone: 'good' | 'bad' | 'wait'; children: React.ReactNode }) {
  const cls = tone === 'good' ? 'bg-brand text-white dark:text-[#2a0505]' : tone === 'bad' ? 'bg-danger text-white' : 'bg-muted text-muted-foreground';
  return (
    <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 12 }} className={`mx-auto grid h-24 w-24 place-items-center rounded-full ${cls}`}>
      {children}
    </motion.div>
  );
}

function ReturnContent() {
  const params = useSearchParams();
  const router = useRouter();
  const reference = params.get('reference') ?? '';
  const { user, ready } = useRequireAuth();
  const qc = useQueryClient();
  const config = useConfig();
  const payment = useVerifyPayment(ready && user ? reference : '');
  const orderId = payment.data?.orderId;
  const order = useQuery({ queryKey: ['my-order', orderId], queryFn: () => getMyOrder(orderId as string), enabled: !!orderId });

  const simulate = useMutation({
    mutationFn: (outcome: 'SUCCESS' | 'FAILED') => simulatePayment(reference, outcome),
    onSuccess: () => Promise.all(['payment', 'my-order', 'my-orders'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not update the payment. Please try again.'),
  });

  /** Pay again after a failure, or reopen the payment page of an order still waiting. */
  const payAgain = useMutation({
    mutationFn: () => retryPayment(orderId as string),
    onSuccess: (p) => goToPayment(p.authorizationUrl, router.push),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not open the payment page. Please try again.'),
  });

  if (!reference) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-extrabold">No payment to show</h1>
        <p className="mt-2 text-muted-foreground">This page needs a payment reference. You can find your orders in your account.</p>
        <Button asChild className="mt-6"><Link href="/account/orders">My orders</Link></Button>
      </div>
    );
  }
  if (!ready || !user || payment.isLoading) return <div className="mx-auto max-w-lg space-y-4 px-4 py-16"><Skeleton className="mx-auto h-24 w-24 rounded-full" /><Skeleton className="h-8" /><Skeleton className="h-20" /></div>;
  if (payment.isError) {
    const missing = payment.error instanceof ApiError && payment.error.status === 404;
    return missing ? (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-extrabold">We couldn’t find that payment</h1>
        <p className="mt-2 text-muted-foreground">It may belong to a different account. Check My orders for the status of your purchases.</p>
        <Button asChild className="mt-6"><Link href="/account/orders">My orders</Link></Button>
      </div>
    ) : <ErrorState onRetry={() => payment.refetch()} message="We couldn’t check your payment." />;
  }

  const { paymentStatus, orderStatus } = payment.data!;
  const number = order.data?.number;
  const total = order.data ? formatNaira(order.data.total) : undefined;
  const cancelledUnpaid = orderStatus === 'CANCELLED' && paymentStatus === 'PENDING';
  const orderLink = orderId ? `/account/orders/${orderId}` : '/account/orders';
  const actions = (
    <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
      <Button asChild size="lg"><Link href={orderLink}>{paymentStatus === 'SUCCESS' ? 'Track my order' : 'View my order'}</Link></Button>
      <Button asChild size="lg" variant="outline"><Link href="/products">Continue shopping</Link></Button>
    </div>
  );

  if (paymentStatus === 'SUCCESS') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Confetti />
        <Badge tone="good"><Check className="h-12 w-12" strokeWidth={3} /></Badge>
        <h1 className="mt-6 font-display text-3xl font-extrabold">Payment received</h1>
        <p className="mt-2 text-muted-foreground">Order <strong className="text-foreground">{number ?? ''}</strong>{total ? ` (${total})` : ''} is confirmed.{order.data?.deliverySlot ? ` Delivery: ${order.data.deliverySlot}.` : ''}</p>
        {actions}
      </div>
    );
  }

  if (paymentStatus === 'REFUNDED' || orderStatus === 'REFUND_PENDING' || orderStatus === 'REFUNDED') {
    const done = paymentStatus === 'REFUNDED' || orderStatus === 'REFUNDED';
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Badge tone="wait"><Clock className="h-12 w-12" aria-hidden /></Badge>
        <h1 className="mt-6 font-display text-3xl font-extrabold">{done ? 'This payment was refunded' : 'Your refund is on its way'}</h1>
        <p className="mt-2 text-muted-foreground">{number ? `Order ${number}: ` : ''}{done ? 'the money has been returned to you.' : 'we have asked your bank to return the money. It can take a few days to show.'}</p>
        {actions}
      </div>
    );
  }

  if (paymentStatus === 'FAILED') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Badge tone="bad"><X className="h-12 w-12" strokeWidth={3} /></Badge>
        <h1 className="mt-6 font-display text-3xl font-extrabold">Payment didn’t go through</h1>
        <p className="mt-2 text-muted-foreground">You have not been charged{number ? ` for order ${number}` : ''}. You can try again: we will check the items are still available.</p>
        <Button size="lg" className="mt-8" onClick={() => payAgain.mutate()} disabled={payAgain.isPending}>{payAgain.isPending ? 'Opening…' : 'Pay again'}</Button>
        {actions}
      </div>
    );
  }

  if (cancelledUnpaid) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Badge tone="bad"><X className="h-12 w-12" strokeWidth={3} /></Badge>
        <h1 className="mt-6 font-display text-3xl font-extrabold">This order was cancelled</h1>
        <p className="mt-2 text-muted-foreground">It wasn’t paid in time{number ? ` (order ${number})` : ''}, so the items were released. You have not been charged.</p>
        {actions}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <Badge tone="wait"><Clock className="h-12 w-12" aria-hidden /></Badge>
      <h1 className="mt-6 font-display text-3xl font-extrabold">Waiting for your payment</h1>
      <p className="mt-2 text-muted-foreground" role="status">
        {number ? <>Order <strong className="text-foreground">{number}</strong>{total ? ` (${total})` : ''}: </> : null}we’re holding your items and checking for your payment. This page updates by itself.
      </p>
      {!config.data?.paymentSimulator && (
        <Button size="lg" className="mt-6" onClick={() => payAgain.mutate()} disabled={payAgain.isPending || !orderId}>{payAgain.isPending ? 'Opening…' : 'Open the payment page'}</Button>
      )}
      {config.data?.paymentSimulator && (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-accent bg-accent-soft p-5 text-left">
          <p className="font-bold text-accent">Test mode</p>
          <p className="mt-1 text-sm text-foreground">No payment provider is connected on this server and no money moves. Choose how this payment ends:</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Button onClick={() => simulate.mutate('SUCCESS')} disabled={simulate.isPending}>Simulate a successful payment</Button>
            <Button variant="outline" onClick={() => simulate.mutate('FAILED')} disabled={simulate.isPending}>Simulate a failed payment</Button>
          </div>
        </div>
      )}
      {actions}
    </div>
  );
}

export default function CheckoutReturnPage() {
  return (
    <React.Suspense fallback={<div className="mx-auto max-w-lg space-y-4 px-4 py-16"><Skeleton className="mx-auto h-24 w-24 rounded-full" /><Skeleton className="h-8" /></div>}>
      <ReturnContent />
    </React.Suspense>
  );
}
