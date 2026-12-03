import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const refSchema = z.object({
  reservationId: z.string().uuid(),
  token: z.string().uuid(),
  kind: z.enum(["deposit", "balance"]),
  returnUrl: z.string().url().max(500),
});

export const createGuestCheckout = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => refSchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { stripeClient } = await import("./stripe.server");
    const { depositFor, toCents } = await import("./payments");
    const { data: res } = await supabaseAdmin.from("reservations")
      .select("id, restaurant_id, deposit_paid, status, customer_email, restaurants(name, currency, settings_json)")
      .eq("id", data.reservationId).eq("guest_token", data.token).maybeSingle();
    if (!res) return { error: "Booking not found" };
    const rest = res.restaurants as { name: string; currency: string; settings_json: Record<string, unknown> } | null;
    if (!rest) return { error: "Restaurant not found" };
    let amount = 0;
    if (data.kind === "deposit") {
      if (res.deposit_paid) return { error: "Deposit already paid" };
      const { data: o } = await supabaseAdmin.from("orders").select("total_amount")
        .eq("reservation_id", res.id).eq("order_type", "eta_preorder").order("created_at").limit(1).maybeSingle();
      if (!o) return { error: "No pre-order on this booking" };
      amount = depositFor(Number(o.total_amount), Number(rest.settings_json?.["preorder_deposit_pct"]));
    } else {
      const { data: bill, error } = await supabaseAdmin.rpc("guest_bill", { _reservation_id: res.id, _token: data.token });
      if (error || !bill) return { error: "Bill unavailable" };
      amount = Number((bill as { balance_due: number }).balance_due);
    }
    if (amount < 0.5) return { error: "Nothing to pay" };
    const sep = data.returnUrl.includes("?") ? "&" : "?";
    const session = await stripeClient().checkout.sessions.create({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: {
        currency: rest.currency.toLowerCase(),
        unit_amount: toCents(amount),
        product_data: { name: data.kind === "deposit" ? `${rest.name} — pre-order deposit (non-refundable once prep begins)` : `${rest.name} — final bill` },
      } }],
      ...(res.customer_email ? { customer_email: res.customer_email } : {}),
      metadata: { reservation_id: res.id, kind: data.kind },
      success_url: `${data.returnUrl}${sep}session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: data.returnUrl,
    });
    return { url: session.url ?? "" };
  });

export const confirmGuestCheckout = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().min(10).max(200).startsWith("cs_") }).parse(d))
  .handler(async ({ data }) => {
    const { stripeClient, settleSession } = await import("./stripe.server");
    try {
      const session = await stripeClient().checkout.sessions.retrieve(data.sessionId);
      const out = await settleSession(session);
      return { paid: out.settled, kind: out.settled ? out.kind : null };
    } catch (e) {
      console.error("confirm checkout failed", e);
      return { paid: false, kind: null };
    }
  });
