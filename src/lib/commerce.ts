import type { SupabaseClient } from "@supabase/supabase-js";
export type Attempt = {
  id: string;
  restaurant_id: string;
  reservation_id: string;
  account: string | null;
  kind: "balance" | "deposit";
  cents: number;
  expires_at: string;
  settled: boolean;
};
export type Receipt = {
  id: string;
  reservation_id: string | null;
  table_id: string | null;
  amount: number;
  method: string;
  created_at: string;
  session_id: string | null;
};
export const plans = { founding: 99, starter: 149, growth: 249 };
export type Plan = keyof typeof plans;
export function stripeOptions(account: string | null) {
  if (account === null) return {};
  if (!/^acct_[a-zA-Z0-9]+$/.test(account))
    throw Error("Invalid Stripe account");
  return { stripeAccount: account };
}
// Adapter for the local migrations until Lovable regenerates Database.
export function commerce(client: unknown) {
  return client as SupabaseClient;
}
export function csv(rows: unknown[][]) {
  return rows
    .map((row) =>
      row
        .map((v) => {
          const s = String(v ?? "");
          return (
            '"' +
            (typeof v === "string" && /^\s*[=+@-]/.test(s) ? "'" : "") +
            s.replaceAll('"', '""') +
            '"'
          );
        })
        .join(","),
    )
    .join("\r\n");
}
