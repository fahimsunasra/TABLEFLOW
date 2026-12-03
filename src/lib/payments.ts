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
