import Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export function stripeClient() {
  const key = process.env["STRIPE_SECRET_KEY"];
  if (!key) throw new Error("Stripe is not configured");
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
}

/** Mark a deposit or bill paid — only after Stripe reports the session as paid. */
export async function settleSession(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return { settled: false as const };
  const rid = session.metadata?.["reservation_id"];
  const kind = session.metadata?.["kind"];
  if (!rid || (kind !== "deposit" && kind !== "balance")) return { settled: false as const };
  const amount = (session.amount_total ?? 0) / 100;
  const fn = kind === "deposit" ? "settle_deposit" : "settle_balance";
  const { error } = await supabaseAdmin.rpc(fn, { _reservation_id: rid, _amount: amount, _session_id: session.id });
  if (error) throw new Error(error.message);
  return { settled: true as const, kind };
}
