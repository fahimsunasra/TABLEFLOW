import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { commerce } from "./commerce";
export const offer = createServerFn({ method: "POST" })
  .validator((v: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        token: z.string().uuid(),
        action: z.enum(["promo", "send", "redeem", "info"]),
        code: z.string().max(100),
      })
      .parse(v),
  )
  .handler(async ({ data: d }) => {
    const { supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const db = commerce(supabaseAdmin);
    const { data: b } = await db
      .from("reservations")
      .select("restaurant_id,customer_email")
      .eq("id", d.id)
      .eq("guest_token", d.token)
      .single()
      .throwOnError();
    if (d.action === "info") {
      const { data: r } = await db
        .from("retention")
        .select("reward,points_rate,threshold")
        .eq("restaurant_id", b.restaurant_id)
        .maybeSingle();
      return r && r.reward > 0
        ? "Earn AUD " +
            r.reward +
            " off after " +
            r.threshold +
            (r.points_rate > 0
              ? " points (" + r.points_rate + " per dollar)"
              : " visits")
        : "";
    }
    if (d.action === "send") {
      const address = z.string().email().parse(b.customer_email).toLowerCase();
      const { email } = await import("./delivery.server");
      await db
        .from("reward_codes")
        .delete()
        .eq("reservation_id", d.id)
        .lt("created_at", new Date(Date.now() - 60000).toISOString())
        .throwOnError();
      const { data: c } = await db
        .from("reward_codes")
        .insert({
          reservation_id: d.id,
          restaurant_id: b.restaurant_id,
          email: address,
        })
        .select()
        .single()
        .throwOnError();
      const { data: customer } = await db
        .from("customers")
        .select("loyalty_points,reward_visits")
        .eq("restaurant_id", b.restaurant_id)
        .eq("email", address)
        .maybeSingle();
      await email(
        address,
        "TABLEFLOW reward verification",
        "Points " +
          (customer?.loyalty_points ?? 0) +
          " · Visits " +
          (customer?.reward_visits ?? 0) +
          "\nUse this code only on your own booking within ten minutes to redeem your reward.\n" +
          c.code,
        c.code,
      );
      return "Check your booking email for your balance and code";
    }
    if (d.action === "redeem") {
      await db
        .from("reward_codes")
        .delete()
        .eq("reservation_id", d.id)
        .eq("email", b.customer_email.toLowerCase())
        .eq("code", d.code)
        .gt("created_at", new Date(Date.now() - 600000).toISOString())
        .select()
        .single()
        .throwOnError();
    }
    const { data: amount } = await db
      .rpc("apply_offer", {
        _res: d.id,
        _token: d.token,
        _code: d.code,
        _reward: d.action === "redeem",
      })
      .throwOnError();
    return "Discount applied · AUD " + Number(amount).toFixed(2);
  });
