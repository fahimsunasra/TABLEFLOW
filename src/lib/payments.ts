/** Deposit owed on a pre-order total (incl. tax & service) for a 50% or 100% policy. */
export function depositFor(total: number, pct: number): number {
  return Math.round(total * (pct === 100 ? 1 : 0.5) * 100) / 100;
}
/** Remaining balance after the deposit and any earlier payments; never negative. */
export function balanceAfter(total: number, deposit: number, paid = 0): number {
  return Math.max(0, Math.round((total - deposit - paid) * 100) / 100);
}
export function toCents(amount: number): number {
  return Math.round(amount * 100);
}
/** Order total exactly as the server stores it: subtotal + tax + service, rounded to cents. */
export function orderTotal(subtotal: number, taxPct: number, servicePct: number): number {
  return Math.round(subtotal * (1 + taxPct / 100 + servicePct / 100) * 100) / 100;
}
/** Stripe cannot charge below this; smaller leftovers are waived as a rounding adjustment. */
export const STRIPE_MIN_CHARGE = 0.5;
export function isMicroBalance(due: number): boolean {
  return due > 0 && due < STRIPE_MIN_CHARGE;
}
