import { createServerFn } from "@tanstack/react-start";
import { commerce, stripeOptions } from "./commerce";
import { z } from "zod";

const refSchema = z.object({
  reservationId: z.string().uuid(),
  token: z.string().uuid(),
  kind: z.enum(["deposit", "balance"]),
  returnUrl: z.string().url().max(500),
});

export const createGuestCheckout = createServerFn({ method: "POST" })
  .validator((d: unknown) => refSchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const { stripeClient } = await import("./stripe.server");
    const { depositFor, toCents } = await import("./payments");
    const { data: res } = await supabaseAdmin
      .from("reservations")
      .select(
        "id, restaurant_id, deposit_paid, status, customer_email, restaurants(stripe_account_id,stripe_onboarding_complete,name, currency, settings_json)",
      )
      .eq("id", data.reservationId)
      .eq("guest_token", data.token)
      .maybeSingle();
    if (!res) return { error: "Booking not found" };
    const rest = res.restaurants as {
      stripe_account_id: string | null;
      stripe_onboarding_complete: boolean;
      name: string;
      currency: string;
      settings_json: Record<string, unknown>;
    } | null;
    if (!rest) return { error: "Restaurant not found" };
    if (
      rest.currency.toLowerCase() !== "aud" ||
      ["cancelled", "no_show", "completed"].includes(res.status) ||
      (data.kind === "balance" && res.status !== "seated")
    )
      return { error: "Checkout unavailable" };
    let amount = 0;
    if (data.kind === "deposit") {
      if (res.deposit_paid) return { error: "Deposit already paid" };
      const { data: o } = await supabaseAdmin
        .from("orders")
        .select("total_amount")
        .eq("reservation_id", res.id)
        .eq("order_type", "eta_preorder")
        .order("created_at")
        .limit(1)
        .maybeSingle();
      if (!o) return { error: "No pre-order on this booking" };
      amount = depositFor(
        Number(o.total_amount),
        Number(rest.settings_json?.["preorder_deposit_pct"]),
      );
    } else {
      const { data: bill, error } = await supabaseAdmin.rpc("guest_bill", {
        _reservation_id: res.id,
        _token: data.token,
      });
      if (error || !bill) return { error: "Bill unavailable" };
      amount = Number((bill as { balance_due: number }).balance_due);
    }
    if (amount < 0.5) return { error: "Nothing to pay" };
    const { getRequest } = await import("@tanstack/react-start/server");
    if (
      new URL(data.returnUrl).origin !==
      new URL(process.env["APP_URL"] ?? getRequest().url).origin
    )
      throw Error("Invalid return URL");
    const account = rest.stripe_account_id;
    if (account && !rest.stripe_onboarding_complete)
      return { error: "This restaurant must finish Stripe onboarding before accepting online payments" };
    if (account === null && !process.env["STRIPE_SECRET_KEY"]?.startsWith("sk_test_"))
      return { error: "This restaurant must connect Stripe before accepting live payments" };
    const { data: pending } = await commerce(supabaseAdmin)
      .from("checkout_attempts")
      .select("id,kind,account,cents")
      .eq("reservation_id", res.id)
      .eq("settled", false)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle()
      .throwOnError();
    if (pending) {
      if (
        pending.account !== account ||
        pending.kind !== data.kind ||
        pending.cents !== toCents(amount)
      )
        return { error: "An earlier checkout is still open" };
      const active = await stripeClient().checkout.sessions.retrieve(
        pending.id,
        {},
        stripeOptions(account),
      );
      if (active.status === "open" && active.url) return { url: active.url };
      return { error: "Payment is being reconciled" };
    }
    const sep = data.returnUrl.includes("?") ? "&" : "?";
    const session = await stripeClient().checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: rest.currency.toLowerCase(),
              unit_amount: toCents(amount),
              product_data: {
                name:
                  data.kind === "deposit"
                    ? `${rest.name} — pre-order deposit (non-refundable once prep begins)`
                    : `${rest.name} — final bill`,
              },
            },
          },
        ],
        ...(res.customer_email ? { customer_email: res.customer_email } : {}),
        metadata: {
          restaurant_id: res.restaurant_id,
          reservation_id: res.id,
          kind: data.kind,
        },
        success_url: `${data.returnUrl}${sep}session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: data.returnUrl,
        expires_at: Math.floor(Date.now() / 1000) + 1860,
      },
      stripeOptions(account),
    );
    const { error } = await commerce(supabaseAdmin)
      .from("checkout_attempts")
      .insert({
        id: session.id,
        restaurant_id: res.restaurant_id,
        reservation_id: res.id,
        account,
        kind: data.kind,
        cents: toCents(amount),
        expires_at: new Date(session.expires_at * 1000).toISOString(),
      });
    if (error) {
      await stripeClient().checkout.sessions.expire(
        session.id,
        {},
        stripeOptions(account),
      );
      throw error;
    }
    return { url: session.url ?? "" };
  });

export const confirmGuestCheckout = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({ sessionId: z.string().min(10).max(200).startsWith("cs_") })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { stripeClient, settleSession } = await import("./stripe.server");
    try {
      const { supabaseAdmin } =
        await import("@/integrations/supabase/client.server");
      const { data: a, error } = await commerce(supabaseAdmin)
        .from("checkout_attempts")
        .select("account")
        .eq("id", data.sessionId)
        .single();
      if (error) throw error;
      const session = await stripeClient().checkout.sessions.retrieve(
        data.sessionId,
        {},
        stripeOptions(a.account),
      );
      const out = await settleSession(session, a.account);
      return { paid: out.settled, kind: out.settled ? out.kind : null };
    } catch (e) {
      console.error("confirm checkout failed", e);
      return { paid: false, kind: null };
    }
  });
