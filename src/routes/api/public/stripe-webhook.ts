import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/stripe-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["STRIPE_WEBHOOK_SECRET"];
        const sig = request.headers.get("stripe-signature");
        if (!secret || !sig) return new Response("Missing signature", { status: 400 });
        const body = await request.text();
        const { default: Stripe } = await import("stripe");
        const { stripeClient, settleSession } = await import("@/lib/stripe.server");
        let event;
        try {
          event = await stripeClient().webhooks.constructEventAsync(body, sig, secret, undefined, Stripe.createSubtleCryptoProvider());
        } catch {
          return new Response("Invalid signature", { status: 400 });
        }
        if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
          try { await settleSession(event.data.object); } catch (e) { console.error("settle failed", e); return new Response("retry", { status: 500 }); }
        }
        return new Response("ok");
      },
    },
  },
});
