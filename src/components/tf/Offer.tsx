import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { offer } from "@/lib/offer.functions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
export function Offer({ id, token }: { id: string; token: string }) {
  const [code, set] = useState(""),
    [busy, wait] = useState(false);
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ["reward", id],
    queryFn: () => offer({ data: { id, token, code: "", action: "info" } }),
  });
  async function act(action: "promo" | "send" | "redeem") {
    wait(true);
    try {
      toast.success(
        await offer({ data: { id, token, code: code.trim(), action } }),
      );
      set("");
      for (const k of ["guest-track", "guest-bill"])
        await qc.invalidateQueries({ queryKey: [k, id] });
    } catch {
      toast.error(
        "Offer unavailable. Check your code, booking email and payment status.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="my-3 space-y-2">
      <Input
        placeholder="Promo or reward code"
        value={code}
        onChange={(e) => set(e.target.value)}
      />
      <Button
        variant="outline"
        disabled={!code || busy}
        onClick={() => act("promo")}
      >
        Apply promo
      </Button>
      {info.data && (
        <>
          <p>{info.data}</p>
          <Button disabled={busy} variant="outline" onClick={() => act("send")}>
            Email balance and code
          </Button>{" "}
          <Button disabled={!code || busy} onClick={() => act("redeem")}>
            Redeem
          </Button>
        </>
      )}
    </div>
  );
}
