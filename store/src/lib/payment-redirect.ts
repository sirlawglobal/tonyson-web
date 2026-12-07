/**
 * Sends the shopper to a payment page. A page on this site (test mode) is a client-side navigation; the payment provider's
 * page is a full redirect. The stored cart is removed first for the redirect, because the page unloads before React can save it.
 */
export function goToPayment(url: string, push: (path: string) => void): void {
  try {
    const target = new URL(url);
    if (target.origin === window.location.origin) {
      push(`${target.pathname}${target.search}`);
      return;
    }
  } catch {
    /* not a valid address: fall through to a full redirect */
  }
  try {
    localStorage.removeItem('tny:cart');
  } catch {
    /* storage unavailable */
  }
  window.location.assign(url);
}
