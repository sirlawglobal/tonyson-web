/**
 * The promo code a shopper applied in the cart, kept for this browser tab so checkout starts with it too.
 * It is only a remembered code: every price still comes from the server, which ignores a code that is no longer usable.
 */
const KEY = 'tny:promo';

export function loadPromo(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function savePromo(code: string | undefined): void {
  try {
    if (code) sessionStorage.setItem(KEY, code);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the code simply is not remembered */
  }
}
