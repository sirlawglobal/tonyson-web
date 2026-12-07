'use client';

import { formatNaira } from '@sirlawglobal/contracts';
import { useConfig } from '@/lib/queries';

/** "on orders over ₦25,000", read from the store settings so staff changes show up here (generic wording until they load). */
export function FreeDeliveryOver() {
  const { data } = useConfig();
  return <>{data ? `on orders over ${formatNaira(data.freeDeliveryThreshold)}` : 'on qualifying orders'}</>;
}
