'use client';

import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A small product photo for lists. A product can have no photo yet (staff create it before the photo exists, and the API then returns
 * `images: []`), and a photo's address can stop working (for example the host that serves it is not running), so both show a neutral
 * tile instead of the browser's broken-image icon.
 */
export function ProductThumb({ src, className }: { src?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return (
      <div aria-hidden className={cn('grid shrink-0 place-items-center rounded-md border border-border bg-muted text-muted-foreground', className)}>
        <Package className="size-1/2" />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={cn('shrink-0 rounded-md border border-border bg-muted object-cover', className)} />;
}
