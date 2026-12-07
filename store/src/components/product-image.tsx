'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { Package } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A product photo, or a neutral tile when the product has none (staff can create a product before its photo exists,
 * and the API returns `images: []` for it) or when the photo cannot be loaded (its address stopped working).
 * Pass the same sizing classes you would give an <img>.
 */
export function ProductImage({ src, alt = '', className, style }: { src?: string; alt?: string; className?: string; style?: CSSProperties }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return (
      <div role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} className={cn('grid place-items-center bg-muted text-muted-foreground', className)} style={style}>
        <Package className="h-1/3 w-1/3 max-h-10 max-w-10" aria-hidden />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={className} style={style} />;
}
