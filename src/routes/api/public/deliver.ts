import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/deliver")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } =
          await import("@/integrations/supabase/cron-auth");
        const denial = await authenticateCronRequest(request);
        if (denial) return denial;
        const { dispatch } = await import("@/lib/delivery.server");
        return Response.json(await dispatch());
      },
    },
  },
});
