import { useEffect, useState, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "./Ui";
import { supabase } from "@/integrations/supabase/client";
import { billing } from "@/lib/billing.functions";
import { commerce, plans, csv, type Receipt, type Plan } from "@/lib/commerce";
import { useDateRange, ymd } from "@/lib/date-range";
import { planNames } from "@/lib/subscription";
import type { Membership } from "@/lib/tenant";
type Props = { m: Membership };
type StripeState = { stripe_account_id: string | null; stripe_onboarding_complete: boolean; subscription_plan?: Plan | null; subscription_status?: string; trial_ends_at?: string; stripe_customer_id?: string | null };
const db = commerce(supabase);
function download(name: string, rows: unknown[][]) {
  const el = document.createElement("a");
  el.href = URL.createObjectURL(
    new Blob([csv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  el.download = name + ".csv";
  document.body.appendChild(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(el.href), 30000);
}
function StripePanel({
  m,
  subscription = false,
}: Props & { subscription?: boolean }) {
  const id = m.restaurant_id;
  const callBilling = useServerFn(billing);
  const mutation = useMutation({ mutationFn: callBilling });
  const q = useQuery({
    queryKey: ["stripe", id, subscription],
    refetchInterval: subscription ? 15000 : false,
    queryFn: async () =>
      (
        await db
          .from("restaurants")
          .select(
            subscription ? "stripe_account_id,stripe_onboarding_complete,subscription_plan,subscription_status,trial_ends_at,stripe_customer_id" : "stripe_account_id,stripe_onboarding_complete",
          )
          .eq("id", id)
          .returns<StripeState[]>()
          .single()
          .throwOnError()
      ).data,
  });
  const [busy, setBusy] = useState(false);
  const once = useRef(false);
  async function go(
    action: Plan | "oauth" | "create" | "refresh" | "callback" | "portal" | "subscription-refresh",
  ) {
    setBusy(true);
    const params = new URLSearchParams(location.search);
    try {
      const url = await mutation.mutateAsync({
        data: {
          id,
          action,
          ...(params.get("code") ? { code: params.get("code")! } : {}),
          ...(params.get("state") ? { state: params.get("state")! } : {}),
        },
      });
      location.assign(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Stripe is unavailable. Please try again.");
      setBusy(false);
    }
  }
  useEffect(() => {
    if (once.current || m.role !== "owner") return;
    const p = new URLSearchParams(location.search);
    once.current = true;
    if (subscription) {
      if (p.has("done")) void go("subscription-refresh");
      else if (p.has("cancelled")) toast.info("Plan checkout cancelled. Your current subscription has not changed.");
      return;
    }
    if (p.has("code") && p.has("state")) void go("callback");
    else if (p.has("error")) toast.error("Stripe connection was cancelled. You can try again.");
    else if (p.has("done")) void go("refresh");
    else if (p.has("refresh")) void go("create");
  }, []);
  const r = q.data;
  if (!r) return <p>{q.error ? "Billing unavailable" : "Loading billing…"}</p>;
  const end = new Date(r.trial_ends_at ?? 0);
  const trial = !r.subscription_plan || r.subscription_status === "trialing";
  return (
    <Panel className="space-y-4">
      {subscription ? (
        <>
          <h2 className="font-semibold">
            {r.subscription_plan ? planNames[r.subscription_plan] : "30-day free trial"} ·{" "}
            {trial && end < new Date() ? "Trial ended" : r.subscription_status?.replaceAll("_", " ")}
          </h2>
          {trial && <p>{end < new Date() ? "Trial ended" : "Trial ends"} {end.toLocaleDateString("en-AU")}. Choose a plan to set up monthly billing.</p>}
          <p className="text-sm text-muted-foreground">AUD monthly subscriptions. Manage cards, invoices and plan changes in Stripe Customer Portal.</p>
          {m.role !== "owner" && <p>Only the restaurant owner can manage subscription billing.</p>}
          <div className="flex flex-wrap gap-3">
            {(Object.keys(plans) as Plan[]).map((k) => (
              <Button
                key={k}
                disabled={busy || m.role !== "owner"}
                variant="outline"
                onClick={() => go(k)}
              >
                {planNames[k]}{" "}
                · AUD ${plans[k]}/mo
              </Button>
            ))}
          </div>
          <Button
            disabled={busy || !r.stripe_customer_id || m.role !== "owner"}
            onClick={() => go("portal")}
          >
            Manage cards and invoices
          </Button>
          <Button variant="outline" disabled={busy || m.role !== "owner"} onClick={() => go("subscription-refresh")}>Refresh subscription status</Button>
          {busy && <p role="status">Opening Stripe…</p>}
        </>
      ) : (
        <>
          <h2 className="font-semibold">
            Stripe ·{" "}
            {r.stripe_onboarding_complete ? "Connected · Ready to accept payments" : r.stripe_account_id ? "Connected · Finish onboarding" : "Not connected"}
          </h2>
          {m.role === "owner" && (
            <div className="flex flex-wrap gap-2">
              {!r.stripe_account_id && (
                <Button disabled={busy} onClick={() => go("oauth")}>
                  Connect with Stripe
                </Button>
              )}
              {!r.stripe_onboarding_complete && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => go("create")}
                >
                  {r.stripe_account_id
                    ? "Continue onboarding"
                    : "Create Stripe account"}
                </Button>
              )}
              {r.stripe_account_id && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => go("refresh")}
                >
                  Refresh status
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
function Ledger({ m, accounting = false }: Props & { accounting?: boolean }) {
  const [term, set] = useState("");
  const [method, setMethod] = useState("");
  const [page, setPage] = useState(0);
  const { from, to } = useDateRange();
  const q = useQuery({
    queryKey: ["ledger", m.restaurant_id, accounting, from, to, term, method, page],
    refetchInterval: 15000,
    queryFn: async () => {
      let query = db.from("payment_ledger").select("*")
        .eq("restaurant_id", m.restaurant_id)
        .order("created_at", { ascending: false }).order("id");
      if (accounting) query = query.gte("created_at", from.toISOString()).lt("created_at", to.toISOString());
      if (method) query = query.eq("method", method);
      const clean = term.trim();
      if (clean) {
        if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(clean)) query = query.eq("reservation_id", clean);
        else query = query.ilike("method", "%" + clean.replace(/[%_]/g, "") + "%");
      }
      if (accounting) {
        const rows: Receipt[] = [];
        for (;;) {
          const { data } = await query.range(rows.length, rows.length + 499).returns<Receipt[]>().throwOnError();
          if (!data.length) return rows;
          rows.push(...data);
        }
      }
      const { data } = await query.range(page * 50, page * 50 + 49).returns<Receipt[]>().throwOnError();
      return data;
    },
  });
  const rows = q.data ?? [];
  function exportBank(myob: boolean) {
    const lines = rows
      .filter((r) => r.method !== "Rounding Adjustment")
      .map((r) => [
        new Date(r.created_at).toLocaleDateString("en-AU", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }),
        Number(r.amount).toFixed(2),
        r.method,
        r.session_id ?? r.id,
      ]);
    download(
      myob ? "myob" : "xero",
      myob
        ? lines.map(([date, amount, method, id]) => [
            date,
            amount,
            method + " " + id,
          ])
        : [["Date", "Amount", "Payee", "Reference"], ...lines],
    );
  }
  return (
    <Panel className="mt-4 space-y-3">
      <h2 className="font-semibold">
        {accounting ? "Accounting exports · selected dates" : "Payment ledger"}
      </h2>
      <Input
        aria-label="Search payment ledger"
        placeholder="Search method or full booking reference"
        value={term}
        onChange={(e) => { set(e.target.value); setPage(0); }}
      />
      <select aria-label="Payment method" value={method} onChange={e => { setMethod(e.target.value); setPage(0); }} className="rounded-md border bg-background p-2">
        <option value="">All methods</option>
        {["Deposit", "Online Card", "EFTPOS", "Cash", "Rounding Adjustment"].map(x => <option key={x}>{x}</option>)}
      </select>
      <Button variant="outline" onClick={() => q.refetch()}>Refresh ledger</Button>
      {q.isLoading && <p>Loading payments…</p>}
      {q.error ? (
        <p>Ledger unavailable</p>
      ) : accounting ? (
        <div className="flex gap-2">
          <Button onClick={() => exportBank(false)}>Xero CSV</Button>
          <Button onClick={() => exportBank(true)}>MYOB CSV</Button>
        </div>
      ) : (
        <div className="max-h-96 overflow-auto">
          {rows.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap justify-between border-b py-3 text-sm"
            >
              <span>
                {new Date(r.created_at).toLocaleString("en-AU")} · {r.method}
              </span>
              <strong>${Number(r.amount).toFixed(2)}</strong>
              <small className="w-full break-all">
                Booking: {r.reservation_id ?? "Counter walk-in"} · {r.session_id ?? r.id}
              </small>
            </div>
          ))}
          {!rows.length && !q.isLoading && "No matching receipts"}
        </div>
      )}
      {!accounting && <div className="flex items-center gap-3"><Button variant="outline" disabled={page === 0 || q.isFetching} onClick={() => setPage(page - 1)}>Previous payments</Button><span>Page {page + 1}</span><Button variant="outline" disabled={rows.length < 50 || q.isFetching} onClick={() => setPage(page + 1)}>Next payments</Button></div>}
    </Panel>
  );
}
export function Payments({ m }: Props) {
  return (
    <>
      <StripePanel m={m} />
      <Ledger m={m} />
    </>
  );
}
export function Subscription({ m }: Props) {
  return <StripePanel m={m} subscription />;
}
export function Analytics({ m }: Props) {
  const { from, to, preset, setPreset, setCustom } = useDateRange();
  const validRange = from < to;
  const q = useQuery({
    queryKey: ["report", m.restaurant_id, ymd(from), ymd(to)],
    enabled: validRange,
    queryFn: async () => (await supabase.rpc("restaurant_report", {
      _rid: m.restaurant_id, _start: ymd(from), _end: ymd(to),
    }).throwOnError()).data as Record<string, number | null>,
  });
  const rows = Object.entries(q.data ?? {}).sort(([a, x], [b, y]) =>
    a.startsWith("Units") && b.startsWith("Units") ? Number(y) - Number(x) : a.localeCompare(b));
  const lastDate = new Date(to); lastDate.setDate(lastDate.getDate() - 1);
  return <div className="space-y-4">
    <Panel className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Report dates">
        {([['today','Today'],['7d','7 Days'],['30d','30 Days'],['custom','Custom']] as const).map(([value,label]) =>
          <Button key={value} variant={preset === value ? "default" : "outline"} onClick={() => setPreset(value)}>{label}</Button>)}
      </div>
      {preset === "custom" && <div className="flex flex-wrap gap-3">
        <label>Report start date<Input type="date" value={ymd(from)} onChange={e => e.target.value && setCustom({ from: new Date(e.target.value + "T00:00"), to: lastDate })} /></label>
        <label>Report end date<Input type="date" value={ymd(lastDate)} onChange={e => e.target.value && setCustom({ from, to: new Date(e.target.value + "T00:00") })} /></label>
      </div>}
      <p className="text-sm text-muted-foreground">{ymd(from)} to {ymd(lastDate)} · Restaurant local dates. Gross revenue and dishes: non-cancelled orders by order date, including unpaid orders. Visits and spend per completed cover: booking date. Payments: receipt date; rounding waivers are not cash received.</p>
      <p className="text-sm text-muted-foreground">Deposit rate: paid pre-order bookings / all pre-order bookings. Turnover: seated-to-completed minutes (recorded from Phase 2 onward). A dash means no eligible data.</p>
      <div className="flex gap-3">
        <Button disabled={!q.data || !!q.error || q.isFetching || !validRange} onClick={() => download("tableflow-analytics-" + ymd(from) + "-" + ymd(lastDate), [["Start date","End date","Metric","Value"], ...rows.map(([metric,value]) => [ymd(from),ymd(lastDate),metric,value])])}>Export CSV</Button>
        <Button variant="outline" disabled={q.isFetching || !validRange} onClick={() => q.refetch()}>Refresh report</Button>
      </div>
      {!validRange && <p role="alert">Choose an end date on or after the start date.</p>}
      {q.isLoading && <p role="status">Loading report…</p>}
      {q.error && <p role="alert">Report unavailable. Check your restaurant membership and try Refresh report.</p>}
    </Panel>
    {!q.error && validRange && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map(([label,n]) => <Panel key={label}><p className="text-sm text-muted-foreground">{label}</p><strong className="tabular text-2xl">{n === null ? "—" : label.includes("AUD") || label.startsWith("Payments") ? `$${Number(n).toFixed(2)}` : label.includes("%") ? `${n}%` : n}</strong></Panel>)}
    </div>}
  </div>;
}
export function Promotions({ m }: Props) {
  const id = m.restaurant_id;
  const q = useQuery({
    queryKey: ["offers", id],
    queryFn: async () =>
      (
        await db
          .from("promotions")
          .select("*")
          .eq("restaurant_id", id)
          .throwOnError()
      ).data,
  });
  return (
    <Panel className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget,
            d = new FormData(f),
            code = String(d.get("code")).trim().toUpperCase();
          const { error } = await db
            .from("promotions")
            .insert({
              restaurant_id: id,
              title: d.get("title"),
              code: code || null,
              automatic: !code,
              promo_type: d.get("type"),
              discount_value: Number(d.get("value")),
              min_order_amount: Number(d.get("min")),
              starts: d.get("start"),
              ends: d.get("end"),
              valid_days: d.getAll("day").map(Number),
            });
          if (error) {
            toast.error(error.message);
            return;
          }
          f.reset();
          void q.refetch();
        }}
      >
        <Input name="title" placeholder="Offer name" required />
        <Input name="code" placeholder="Code · blank for automatic" />
        <select name="type">
          <option value="percentage">Percent off</option>
          <option value="fixed">AUD off</option>
        </select>
        <Input
          name="value"
          type="number"
          min=".01"
          step=".01"
          required
          placeholder="Discount"
        />
        <Input
          name="min"
          type="number"
          min="0"
          step=".01"
          placeholder="Minimum spend"
        />
        <div className="flex">
          <Input name="start" type="time" defaultValue="00:00" required />
          <Input name="end" type="time" defaultValue="23:59" required />
        </div>
        <div className="flex flex-wrap gap-2">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x, i) => (
            <label key={x}>
              <input type="checkbox" name="day" defaultChecked value={i} /> {x}
            </label>
          ))}
        </div>
        <Button>Create offer</Button>
      </form>
      {q.data?.map((p) => (
        <div
          key={p.id}
          className="flex items-center justify-between border-t pt-2"
        >
          {p.title} · {p.code ?? "Automatic"} · {p.discount_value}
          {p.promo_type === "fixed" ? " AUD" : "%"}
          <Button
            variant="outline"
            onClick={async () => {
              const { error } = await db
                .from("promotions")
                .update({ is_active: !p.is_active })
                .eq("id", p.id);
              if (error) toast.error(error.message);
              else void q.refetch();
            }}
          >
            {p.is_active ? "Disable" : "Enable"}
          </Button>
        </div>
      ))}
    </Panel>
  );
}
function Preferences({ m, kind }: Props & { kind: string }) {
  const id = m.restaurant_id;
  const q = useQuery({
    queryKey: ["prefs", id],
    queryFn: async () =>
      (
        await db
          .from("retention")
          .select("*")
          .eq("restaurant_id", id)
          .maybeSingle()
          .throwOnError()
      ).data ?? {},
  });
  if (m.role !== "owner") return <p>Owner access required</p>;
  const r = q.data;
  if (!r) return <p>{q.error ? "Settings unavailable" : "Loading…"}</p>;
  return (
    <Panel>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          const fields =
            kind === "loyalty"
              ? {
                  points_rate: Number(d.get("rate")),
                  threshold: Number(d.get("threshold")),
                  reward: Number(d.get("reward")),
                }
              : kind === "pos"
                ? { pos_url: d.get("url") || null }
                : { events: d.getAll("event") };
          const { error } = await db
            .from("retention")
            .upsert({ restaurant_id: id, ...fields });
          if (error) toast.error(error.message);
          else {
            toast.success("Saved");
            void q.refetch();
          }
        }}
      >
        {kind === "loyalty" ? (
          <>
            <label>
              Points per AUD spent (0 counts visits)
              <Input
                name="rate"
                type="number"
                step=".01"
                min="0"
                defaultValue={r.points_rate ?? 0}
              />
            </label>
            <label>
              Points or visits required
              <Input
                name="threshold"
                type="number"
                min="1"
                defaultValue={r.threshold ?? 100}
              />
            </label>
            <label>
              Reward AUD (0 disables)
              <Input
                name="reward"
                type="number"
                min="0"
                step=".01"
                defaultValue={r.reward ?? 0}
              />
            </label>
          </>
        ) : kind === "pos" ? (
          <label>
            POS / EFTPOS webhook URL
            <Input name="url" type="url" defaultValue={r.pos_url} />
          </label>
        ) : (
          Object.entries({
            booking: "Booking confirmation and tracking link",
            deposit: "Deposit receipt",
            reminder: "Two-hour reminder",
            thanks: "Post-visit thank-you",
          }).map(([k, v]) => (
            <label className="block" key={k}>
              <input
                name="event"
                value={k}
                type="checkbox"
                defaultChecked={r.events?.includes(k)}
              />{" "}
              {v}
            </label>
          ))
        )}
        <Button>Save settings</Button>
      </form>
    </Panel>
  );
}
export const Loyalty = ({ m }: Props) => <Preferences m={m} kind="loyalty" />;
export const Notifications = ({ m }: Props) => (
  <Preferences m={m} kind="events" />
);
export function Integrations({ m }: Props) {
  const [table, set] = useState("");
  const base =
    typeof window === "undefined"
      ? ""
      : location.origin + "/guest/" + m.restaurants.slug;
  return (
    <div className="space-y-4">
      <Preferences m={m} kind="pos" />
      <Ledger m={m} accounting />
      <Input
        placeholder="Table number for QR orders"
        value={table}
        onChange={(e) => set(e.target.value)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          ["Reserve a Table", base + "?mode=book"],
          [
            "QR Menu",
            base + (table ? "?table=" + encodeURIComponent(table) : ""),
          ],
        ].map(([title, url]) => (
          <Panel key={title}>
            <h3>{title}</h3>
            <img
              width={160}
              alt={title}
              src={
                "https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=" +
                encodeURIComponent(url!)
              }
            />
            <Button
              onClick={() =>
                navigator.clipboard
                  .writeText(url!)
                  .then(() => toast.success("Link copied"))
              }
            >
              Copy link
            </Button>
          </Panel>
        ))}
      </div>
    </div>
  );
}
