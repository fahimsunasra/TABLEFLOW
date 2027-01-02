import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { commerce } from "./commerce";
export const billing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum([
          "oauth",
          "create",
          "refresh",
          "callback",
          "portal",
          "subscription-refresh",
          "founding",
          "starter",
          "growth",
        ]),
        state: z.string().uuid().optional(),
        code: z.string().optional(),
      })
      .parse(v),
  )
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const id = data.id;
    const { data: member } = await context.supabase
      .from("staff_members")
      .select("role")
      .eq("restaurant_id", id)
      .eq("user_id", context.userId)
      .eq("is_active", true)
      .single();
    if (!member) throw Error("Your account is not linked to this restaurant. Ask its owner to link an active staff membership.");
    if (member.role !== "owner") throw Error("Only the restaurant owner can manage subscription billing.");
    const { stripeClient } = await import("./stripe.server");
    const db = commerce(supabaseAdmin), stripe = stripeClient();
    const { data: r } = await db
      .from("restaurants")
      .select("*")
      .eq("id", id)
      .single()
      .throwOnError();
    const { getRequest } = await import("@tanstack/react-start/server");
    const base = new URL("/app/owner/", process.env["APP_URL"] ?? getRequest().url).href;
    const back = base + "billing",
      sub = base + "subscription";
    const save = async (fields: Record<string, unknown>) => {
      await db.from("restaurants").update(fields).eq("id", id).throwOnError();
    };
    const a = data.action;
    if (a === "oauth") {
      if (r.stripe_account_id || !process.env["STRIPE_CLIENT_ID"])
        throw Error("Cannot link account");
      const { data: s } = await db
        .from("connect_states")
        .insert({ restaurant_id: id, user_id: context.userId })
        .select()
        .single()
        .throwOnError();
      return stripe.oauth.authorizeUrl({
        client_id: process.env["STRIPE_CLIENT_ID"],
        response_type: "code",
        scope: "read_write",
        state: s.state,
        redirect_uri: back,
      });
    }
    if (a === "callback" || a === "refresh" || a === "create") {
      let account = r.stripe_account_id;
      if (a === "callback") {
        if (account || !data.code || !data.state)
          throw Error("Invalid callback");
        await db
          .from("connect_states")
          .delete()
          .eq("restaurant_id", id)
          .eq("user_id", context.userId)
          .eq("state", data.state)
          .gt("expires_at", new Date().toISOString())
          .select()
          .single()
          .throwOnError();
        account = (
          await stripe.oauth.token({
            grant_type: "authorization_code",
            code: data.code,
          })
        ).stripe_user_id;
      }
      if (!account && a === "create")
        account = (
          await stripe.accounts.create(
            { type: "standard", country: "AU" },
            { idempotencyKey: "connect-" + id },
          )
        ).id;
      if (!account) throw Error("Missing Stripe account");
      const info = await stripe.accounts.retrieve(account);
      const ready = info.charges_enabled && info.details_submitted;
      if (!r.stripe_account_id)
        await db
          .from("restaurants")
          .update({
            stripe_account_id: account,
            stripe_onboarding_complete: ready,
          })
          .eq("id", id)
          .is("stripe_account_id", null)
          .select()
          .single()
          .throwOnError();
      else await save({ stripe_onboarding_complete: ready });
      if (!ready && (a === "create" || a === "callback"))
        return (
          await stripe.accountLinks.create({
            account,
            type: "account_onboarding",
            refresh_url: back + "?refresh=1",
            return_url: back + "?done=1",
          })
        ).url;
      return back;
    }
    if (a === "subscription-refresh") {
      if (r.stripe_customer_id) {
        const subscriptions = await stripe.subscriptions.list({ customer: r.stripe_customer_id, status: "all", limit: 1 });
        if (subscriptions.data[0]) {
          const { syncSubscription } = await import("./subscription.server");
          await syncSubscription(subscriptions.data[0]);
        }
      }
      return sub;
    }
    if (a === "portal" && !r.stripe_customer_id) throw Error("Choose a plan first to set up your billing account.");
    let customer = r.stripe_customer_id;
    if (!customer) {
      customer = (
        await stripe.customers.create(
          { name: r.name, metadata: { restaurant_id: id } },
          { idempotencyKey: "customer-" + id },
        )
      ).id;
      await save({ stripe_customer_id: customer });
    }
    if (
      a === "portal" ||
      (r.stripe_subscription_id && !["canceled", "incomplete_expired"].includes(r.subscription_status))
    )
      return (
        await stripe.billingPortal.sessions.create({
          customer,
          return_url: sub,
        })
      ).url;
    const price = process.env["STRIPE_PRICE_" + a.toUpperCase()];
    if (!price) throw Error("Plan price not configured");
    const details = await stripe.prices.retrieve(price);
    const { validPlanPrice, trialEndFor } = await import("./subscription");
    if (!validPlanPrice(a, details)) throw Error("The selected plan needs an active AUD monthly Stripe price matching the displayed amount.");
    const existing = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
    if (existing.data.some(s => !["canceled", "incomplete_expired"].includes(s.status))) return (await stripe.billingPortal.sessions.create({ customer, return_url: sub })).url;
    const open = await stripe.checkout.sessions.list({
      customer,
      status: "open",
      limit: 20,
    });
    for (const prior of open.data.filter((s) => s.mode === "subscription")) {
      if (prior.metadata?.["plan"] === a && prior.url) return prior.url;
      await stripe.checkout.sessions.expire(prior.id);
    }
    const end = trialEndFor(r.trial_ends_at, Date.now());
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      metadata: { plan: a },
      customer,
      line_items: [{ price, quantity: 1 }],
      subscription_data: {
        metadata: { restaurant_id: id },
        ...(end ? { trial_end: end } : {}),
      },
      success_url: sub + "?done=1",
      cancel_url: sub + "?cancelled=1",
    }, { idempotencyKey: `subscription-${id}-${a}-${Math.floor(Date.now() / 1800000)}` });
    return session.url!;
  });
