import { it, expect } from "vitest";
import { validPlanPrice, trialEndFor } from "../lib/subscription";
import { plans, type Plan } from "../lib/commerce";

it.each(Object.keys(plans) as Plan[])("validates %s as its exact AUD monthly price", plan => {
  const price = { active: true, currency: "aud", unit_amount: plans[plan] * 100, recurring: { interval: "month", interval_count: 1 } };
  expect(validPlanPrice(plan, price)).toBe(true);
  for (const change of [{ currency: "usd" }, { unit_amount: 1 }, { active: false }, { recurring: { interval: "year", interval_count: 1 } }, { recurring: { interval: "month", interval_count: 2 } }])
    expect(validPlanPrice(plan, { ...price, ...change })).toBe(false);
});
it("preserves a 30-day trial end without renewing expired or short trials", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  expect(trialEndFor("2027-02-01T00:00:00Z", now)).toBe(Date.parse("2027-02-01T00:00:00Z") / 1000);
  expect(trialEndFor("2027-01-01T00:00:00Z", now)).toBeUndefined();
  expect(trialEndFor("2027-01-03T00:00:00Z", now)).toBeUndefined();
});