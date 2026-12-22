import { it, expect, vi, beforeEach } from "vitest";
import type Stripe from "stripe";
const { rpc, attempt } = vi.hoisted(() => ({
  rpc: vi.fn(() => ({ throwOnError: async () => ({}) })),
  attempt: {
    id: "cs_valid",
    account: "acct_connected",
    restaurant_id: "tenant",
    reservation_id: "visit",
    cents: 1050,
    kind: "balance",
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: attempt }) }),
      }),
    }),
    rpc,
  },
}));
import { settleSession } from "../lib/stripe.server";
const session = {
  id: "cs_valid",
  payment_status: "paid",
  mode: "payment",
  currency: "aud",
  amount_total: 1050,
  metadata: {
    reservation_id: "visit",
    restaurant_id: "tenant",
    kind: "balance",
  },
} as unknown as Stripe.Checkout.Session;
beforeEach(() => vi.clearAllMocks());
it("rejects payments from other accounts or the platform", async () => {
  for (const acct of [null, "acct_other"])
    await expect(settleSession(session, acct)).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});
it("refuses mismatched cents, currency and tenant", async () => {
  for (const patch of [
    { amount_total: 1049 },
    { currency: "usd" },
    { metadata: { ...session.metadata, restaurant_id: "other" } },
  ]) {
    await expect(
      settleSession({ ...session, ...patch }, attempt.account),
    ).rejects.toThrow();
  }
  expect(rpc).not.toHaveBeenCalled();
});
it("ignores unpaid sessions", async () => {
  expect(
    await settleSession(
      { ...session, payment_status: "unpaid" },
      attempt.account,
    ),
  ).toEqual({ settled: false });
  expect(rpc).not.toHaveBeenCalled();
});
it("submits a verified attempt for atomic settlement", async () => {
  await settleSession(session, attempt.account);
  expect(rpc).toHaveBeenCalledWith("capture_checkout", { _id: session.id });
});
