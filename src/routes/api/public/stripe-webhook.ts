import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/stripe-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["STRIPE_WEBHOOK_SECRET"];
        const sig = request.headers.get("stripe-signature");
        if ((!secret && !process.env["STRIPE_CONNECT_WEBHOOK_SECRET"]) || !sig)
          return new Response("Missing signature", { status: 400 });
        const body = await request.text();
        const { default: Stripe } = await import("stripe");
        const { stripeClient, handleEvent } =
          await import("@/lib/stripe.server");
        for (const key of [
          secret,
          process.env["STRIPE_CONNECT_WEBHOOK_SECRET"],
        ]) {
          if (!key) continue;
          let event;
          try {
            event = await stripeClient().webhooks.constructEventAsync(
              body,
              sig,
              key,
              undefined,
              Stripe.createSubtleCryptoProvider(),
            );
          } catch {
            continue;
          }
          try {
            await handleEvent(event);
            return new Response("ok");
          } catch {
            return new Response("retry", { status: 500 });
          }
        }
        return new Response("Invalid signature", { status: 400 });
      },
    },
  },
});
