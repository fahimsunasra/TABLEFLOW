import Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export function stripeClient() {
  const key = process.env["STRIPE_SECRET_KEY"];
  if (!key) throw new Error("Stripe is not configured");
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
}

import { commerce, type Attempt, plans, type Plan } from "./commerce";
const db = () => commerce(supabaseAdmin);
export async function settleSession(
  session: Stripe.Checkout.Session,
  account: string | null,
) {
  if (session.payment_status !== "paid" || session.mode !== "payment")
    return { settled: false as const };
  const { data: a, error } = await db()
    .from("checkout_attempts")
    .select("*")
    .eq("id", session.id)
    .single<Attempt>();
  if (
    error ||
    a.account !== account ||
    a.cents !== session.amount_total ||
    session.currency !== "aud" ||
    a.reservation_id !== session.metadata?.["reservation_id"] ||
    a.kind !== session.metadata["kind"] ||
    a.restaurant_id !== session.metadata["restaurant_id"]
  )
    throw Error("Unmatched payment");
  await db().rpc("capture_checkout", { _id: a.id }).throwOnError();
  return { settled: true as const, kind: a.kind };
}
export async function handleEvent(event: Stripe.Event) {
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const s = event.data.object;
    if (s.metadata?.["reservation_id"])
      await settleSession(s, event.account ?? null);
  } else if (
    event.type === "account.updated" &&
    event.account === event.data.object.id
  ) {
    await db()
      .from("restaurants")
      .update({
        stripe_onboarding_complete:
          event.data.object.charges_enabled &&
          event.data.object.details_submitted,
      })
      .eq("stripe_account_id", event.account)
      .throwOnError();
  } else if (
    event.type === "account.application.deauthorized" &&
    event.account
  ) {
    await db()
      .from("restaurants")
      .update({ stripe_onboarding_complete: false })
      .eq("stripe_account_id", event.account)
      .throwOnError();
  } else if (
    !event.account &&
    event.type.startsWith("customer.subscription.")
  ) {
    const sub = await stripeClient().subscriptions.retrieve(
      (event.data.object as Stripe.Subscription).id,
    );
    const plan = (Object.keys(plans) as Plan[]).find(
      (p) =>
        process.env["STRIPE_PRICE_" + p.toUpperCase()] ===
        sub.items.data[0]?.price.id,
    );
    if (plan && sub.metadata["restaurant_id"])
      await db()
        .from("restaurants")
        .update({
          subscription_status: sub.status,
          subscription_plan: plan,
          ...(sub.trial_end
            ? { trial_ends_at: new Date(sub.trial_end * 1000).toISOString() }
            : {}),
        })
        .eq("id", sub.metadata["restaurant_id"])
        .eq("stripe_customer_id", String(sub.customer))
        .throwOnError();
  }
}
