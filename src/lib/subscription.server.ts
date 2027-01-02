import type Stripe from "stripe";
import { plans, type Plan } from "./commerce";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { validPlanPrice } from "./subscription";

// Caller retrieves the current subscription from Stripe, not an old event snapshot.
export async function syncSubscription(sub: Stripe.Subscription) {
  const price = sub.items.data[0]?.price;
  const plan = (Object.keys(plans) as Plan[]).find(p =>
    process.env["STRIPE_PRICE_" + p.toUpperCase()] === price?.id);
  if (!plan || !price || !validPlanPrice(plan, { ...price, active: true }) || sub.items.data.length !== 1 || sub.items.data[0]?.quantity !== 1)
    throw Error("Unrecognized subscription price");
  const id = sub.metadata["restaurant_id"];
  if (!id) throw Error("Missing subscription restaurant");
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const { data: restaurant } = await supabaseAdmin.from("restaurants")
    .select("stripe_customer_id,stripe_subscription_id,subscription_status").eq("id", id).single().throwOnError();
  if (restaurant.stripe_customer_id !== customer) throw Error("Subscription customer mismatch");
  if (restaurant.stripe_subscription_id && restaurant.stripe_subscription_id !== sub.id &&
    !["canceled", "incomplete_expired"].includes(restaurant.subscription_status))
    throw Error("Subscription reference mismatch");
  await supabaseAdmin.from("restaurants").update({
    subscription_status: sub.status, subscription_plan: plan, stripe_subscription_id: sub.id,
    ...(sub.trial_end ? { trial_ends_at: new Date(sub.trial_end * 1000).toISOString() } : {}),
  }).eq("id", id).eq("stripe_customer_id", customer).throwOnError();
}