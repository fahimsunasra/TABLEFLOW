import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { commerce } from "./commerce";
export async function email(
  to: string,
  subject: string,
  text: string,
  id: string,
) {
  const key = process.env["RESEND_API_KEY"],
    from = process.env["RESEND_FROM"];
  if (!key || !from) throw Error("Configure Resend");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "Idempotency-Key": id,
    },
    body: JSON.stringify({ from, to, subject, text }),
  });
  if (!response.ok) throw Error("Delivery failed");
}
async function hook(url: string, id: string, payload: unknown) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    !process.env["WEBHOOK_ORIGINS"]?.split(",").includes(u.origin)
  )
    throw Error("Destination not approved");
  const response = await fetch(u, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Delivery failed");
}
export async function dispatch() {
  const db = commerce(supabaseAdmin);
  const { data: jobs } = await db.rpc("claim_delivery").throwOnError();
  let failed = 0;
  for (const j of jobs) {
    try {
      const { data: cfg } = await db
        .from("retention")
        .select("*")
        .eq("restaurant_id", j.restaurant_id)
        .single()
        .throwOnError();
      if (j.event === "pos" && cfg.pos_url) {
        const { data: receipt } = await db
          .from("payment_ledger")
          .select("id,method,amount,created_at,reservation_id,table_id")
          .eq("restaurant_id", j.restaurant_id)
          .eq("id", j.receipt)
          .single()
          .throwOnError();
        await hook(cfg.pos_url, j.id, receipt);
      } else if (j.event !== "pos" && cfg.events.includes(j.event)) {
        const { data: r } = await db
          .from("reservations")
          .select("*,restaurants(name,slug)")
          .eq("id", j.reservation_id)
          .eq("restaurant_id", j.restaurant_id)
          .single()
          .throwOnError();
        if (
          j.event !== "reminder" ||
          ["pending", "confirmed"].includes(r.status)
        ) {
          const headline = (
            {
              booking: "Booking received",
              deposit:
                "Deposit received · AUD " +
                Number(r.pre_order_paid_amount).toFixed(2),
              reminder: "Your booking is coming up",
              thanks: "Thank you for dining with us",
            } as Record<string, string>
          )[j.event]!;
          const url = new URL(
            "/guest/" + r.restaurants.slug,
            process.env["APP_URL"],
          );
          url.searchParams.set("mode", "track");
          url.searchParams.set("res", r.id + "." + r.guest_token);
          const message = [
            headline,
            r.restaurants.name,
            r.booking_date + " " + r.arrival_time,
            url.href,
          ].join("\n");
          if (r.customer_email)
            await email(r.customer_email, headline, message, j.id);
          if (r.customer_phone && process.env["SMS_WEBHOOK_URL"])
            await hook(process.env["SMS_WEBHOOK_URL"], j.id, {
              to: r.customer_phone,
              message,
            });
        }
      }
      await db
        .from("delivery_queue")
        .update({ sent: new Date().toISOString() })
        .eq("id", j.id)
        .throwOnError();
    } catch {
      failed++;
    }
  }
  return { claimed: jobs.length, failed };
}
