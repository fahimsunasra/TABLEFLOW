import { plans, type Plan } from "./commerce";

export function validPlanPrice(plan: Plan, price: {
  active: boolean; currency: string; unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
}) {
  return price.active && price.currency === "aud" && price.unit_amount === plans[plan] * 100 &&
    price.recurring?.interval === "month" && price.recurring.interval_count === 1;
}

// Stripe requires at least 48 hours. Never extend or restart a restaurant's trial.
export function trialEndFor(end: string, now: number) {
  const seconds = Math.floor(Date.parse(end) / 1000);
  return seconds > Math.ceil(now / 1000) + 172800 ? seconds : undefined;
}

export const planNames = { founding: "Founding Partner", starter: "Starter", growth: "Growth" };