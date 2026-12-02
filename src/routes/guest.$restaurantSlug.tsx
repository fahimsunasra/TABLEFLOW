import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, MapPin, Minus, Plus, ShieldCheck, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useLiveTables } from "@/lib/realtime";
import { money, settingsOf } from "@/lib/tenant";
import { antiGhostOf, depositDue } from "@/lib/antighost";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Search = {
  table?: string | undefined;
  mode?: "book" | "preorder" | "track" | undefined;
  res?: string | undefined;
};

export const Route = createFileRoute("/guest/$restaurantSlug")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    table: typeof s["table"] === "string" ? s["table"] : undefined,
    mode: s["mode"] === "book" || s["mode"] === "preorder" || s["mode"] === "track" ? s["mode"] : undefined,
    res: typeof s["res"] === "string" ? s["res"] : undefined,
  }),
  head: ({ params }) => {
    const name = params.restaurantSlug.split("-").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
    return {
      meta: [
        { title: `${name} — Order & Book` },
        { name: "description", content: `View the menu, order from your table or book a table at ${name}.` },
        { property: "og:title", content: `${name} — Order & Book` },
        { property: "og:description", content: `Menu, table ordering and bookings for ${name}.` },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary" },
      ],
    };
  },
  component: Guest,
});

const MODES = [["menu", "Menu"], ["preorder", "Pre-Order"], ["book", "Book a table"]] as const;

function Guest() {
  const { restaurantSlug } = Route.useParams();
  const { table, mode, res: trackId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const setMode = (m: Search["mode"], extra?: Partial<Search>) => navigate({ search: { ...extra, table, mode: m } });
  const q = useQuery({
    queryKey: ["guest", restaurantSlug],
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc("get_public_restaurant", { _slug: restaurantSlug }).maybeSingle();
      if (error) throw error;
      if (!r) return null;
      const [c, i] = await Promise.all([
        supabase.from("menu_categories").select("*").eq("restaurant_id", r.id).eq("is_active", true).order("sort_order"),
        supabase.from("menu_items").select("*").eq("restaurant_id", r.id).eq("is_available", true).order("name"),
      ]);
      return { r, cats: c.data ?? [], items: i.data ?? [] };
    },
  });

  useLiveTables(q.data?.r.id, ["menu_items"], [["guest", restaurantSlug]]);
  if (q.isLoading) return <div className="grid min-h-screen place-items-center text-muted-foreground">Loading menu…</div>;
  if (!q.data) return <div className="grid min-h-screen place-items-center p-6 text-center">Restaurant not found.</div>;
  const { r } = q.data;
  const active = mode === "book" || mode === "preorder" || mode === "track" ? mode : "menu";

  return (
    <div className="mx-auto min-h-screen max-w-md bg-background pb-32">
      <header className="bg-navy px-5 pb-6 pt-8 text-primary-foreground">
        <p className="text-xs uppercase tracking-widest opacity-70">{table ? `Table ${table}` : active === "book" ? "Online booking" : active === "preorder" ? "Pre-order before you arrive" : "Menu"}</p>
        <h1 className="mt-1 text-3xl font-bold">{r.name}</h1>
        <p className="text-sm opacity-70">{r.address}</p>
      </header>
      <nav className="sticky top-0 z-10 flex gap-1 border-b bg-background/95 px-4 py-2 backdrop-blur">
        {MODES.map(([m, l]) => (
          <button key={m} onClick={() => setMode(m === "menu" ? undefined : m)} className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium ${active === m ? "bg-navy text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>{l}</button>
        ))}
      </nav>
      {active === "track" && trackId ? <Track slug={r.slug} reservationId={trackId} cur={r.currency} /> :
        active === "preorder" ? <PreOrder data={q.data} onPlaced={(id) => setMode("track", { res: id })} /> :
        active === "book" ? <BookForm slug={r.slug} onBooked={(id) => setMode("track", { res: id })} /> :
        <MenuOrder data={q.data} table={table} />}
      <p className="mt-10 text-center text-xs text-muted-foreground">Powered by TABLEFLOW</p>
    </div>
  );
}

type GuestData = {
  r: { id: string; slug: string; currency: string; tax_rate: number; service_charge_pct: number; settings_json: unknown };
  cats: { id: string; name: string }[];
  items: { id: string; name: string; description: string | null; price: number; category_id: string | null; dietary_tags_array: string[]; is_popular: boolean }[];
};

function MenuOrder({ data, table }: { data: GuestData; table?: string | undefined }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  const [placed, setPlaced] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const cur = data.r.currency;
  const subtotal = useMemo(() => data.items.reduce((s, i) => s + (cart[i.id] ?? 0) * Number(i.price), 0), [cart, data.items]);
  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  const add = (id: string, d: number) => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) + d) }));

  async function place() {
    if (!table) return;
    setBusy(true);
    const items = Object.entries(cart).filter(([, q]) => q > 0).map(([menu_item_id, quantity]) => ({ menu_item_id, quantity }));
    const { data: num, error } = await supabase.rpc("place_guest_order", { _slug: data.r.slug, _table_number: table, _items: items, _notes: notes });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setPlaced(num as number);
    setCart({});
  }

  if (placed)
    return (
      <div className="p-8 text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-success text-success-foreground"><ShoppingBag /></div>
        <h2 className="mt-4 text-xl font-bold">Order sent to the kitchen</h2>
        <p className="tabular mt-1 text-3xl font-bold text-electric">#{placed}</p>
        <Button variant="outline" className="mt-6" onClick={() => setPlaced(null)}>Order more</Button>
      </div>
    );

  return (
    <>
      <nav className="sticky top-0 z-[9] flex gap-2 overflow-x-auto border-b bg-background/95 px-4 py-3 backdrop-blur">
        {data.cats.map((c) => <a key={c.id} href={`#c-${c.id}`} className="shrink-0 rounded-full border px-3 py-1 text-sm">{c.name}</a>)}
      </nav>
      {data.cats.map((c) => (
        <section key={c.id} id={`c-${c.id}`} className="px-4 pt-6">
          <h2 className="mb-3 text-lg font-bold">{c.name}</h2>
          <div className="space-y-3">
            {data.items.filter((i) => i.category_id === c.id).map((i) => (
              <div key={i.id} className="flex gap-3 rounded-2xl border bg-card p-4 shadow-card">
                <div className="flex-1">
                  <div className="font-semibold">{i.name}{i.is_popular && <span className="ml-2 text-xs text-warning">★ Popular</span>}</div>
                  <p className="text-sm text-muted-foreground">{i.description}</p>
                  <div className="tabular mt-2 font-bold">{money(i.price, cur)}</div>
                </div>
                {table && (
                  <div className="flex flex-col items-center justify-end gap-1">
                    {(cart[i.id] ?? 0) > 0 && <>
                      <Button size="icon" variant="outline" onClick={() => add(i.id, -1)} aria-label="Remove one"><Minus /></Button>
                      <span className="tabular font-bold">{cart[i.id]}</span>
                    </>}
                    <Button size="icon" variant="electric" onClick={() => add(i.id, 1)} aria-label={`Add ${i.name}`}><Plus /></Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
      {table && count > 0 && (
        <div className="fixed inset-x-0 bottom-0 mx-auto max-w-md border-t bg-card p-4 shadow-card">
          <Input placeholder="Notes for the kitchen (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} className="mb-3" />
          <Button variant="electric" size="xl" className="w-full justify-between" onClick={place} disabled={busy}>
            <span>Place order · {count} items</span>
            <span className="tabular">{money(subtotal * (1 + Number(data.r.tax_rate) / 100 + Number(data.r.service_charge_pct) / 100), cur)}</span>
          </Button>
        </div>
      )}
    </>
  );
}

function PreOrder({ data, onPlaced }: { data: GuestData; onPlaced: (reservationId: string) => void }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [f, setF] = useState({ name: "", phone: "", email: "", size: "2", date: today(), time: "", notes: "" });
  const [pay, setPay] = useState<"card" | "apple_pay">("card");
  const [busy, setBusy] = useState(false);
  const cur = data.r.currency;
  const ag = antiGhostOf(settingsOf({ settings_json: data.r.settings_json } as never));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const setTime = useCallback((time: string) => setF((x) => ({ ...x, time })), []);
  const add = (id: string, d: number) => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) + d) }));

  const subtotal = data.items.reduce((s, i) => s + (cart[i.id] ?? 0) * Number(i.price), 0);
  const withTax = subtotal * (1 + Number(data.r.tax_rate) / 100 + Number(data.r.service_charge_pct) / 100);
  const deposit = depositDue(subtotal * (1 + Number(data.r.tax_rate) / 100), ag.deposit_pct);
  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  const canSubmit = count > 0 && f.name.trim() && f.phone.trim() && f.date && f.time;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    const items = Object.entries(cart).filter(([, q]) => q > 0).map(([menu_item_id, quantity]) => ({ menu_item_id, quantity }));
    const { data: out, error } = await supabase.rpc("place_guest_preorder", {
      _slug: data.r.slug, _name: f.name.trim(), _phone: f.phone.trim(), _email: f.email.trim(),
      _party_size: Number(f.size) || 2, _booking_date: f.date, _arrival_time: f.time, _items: items, _notes: f.notes,
    });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    const placed = out as { reservation_id: string; guest_token: string };
    const resId = `${placed.reservation_id}.${placed.guest_token}`;
    toast.success(`Booking held — your ${money(deposit, cur)} deposit is still to be paid`);
    onPlaced(resId);
  }

  return (
    <div className="p-4">
      <p className="mb-4 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs leading-relaxed text-warning-foreground">
        Pre-order your food before you arrive and skip the wait. A {ag.deposit_pct}% deposit is required before the kitchen starts.
        <b> Deposit is non-refundable once kitchen preparation begins.</b>
      </p>
      <div className="space-y-3">
        {data.items.map((i) => (
          <div key={i.id} className="flex gap-3 rounded-2xl border bg-card p-4 shadow-card">
            <div className="flex-1">
              <div className="font-semibold">{i.name}{i.is_popular && <span className="ml-2 text-xs text-warning">★ Popular</span>}</div>
              <p className="text-sm text-muted-foreground">{i.description}</p>
              <div className="tabular mt-2 font-bold">{money(i.price, cur)}</div>
            </div>
            <div className="flex flex-col items-center justify-end gap-1">
              {(cart[i.id] ?? 0) > 0 && <>
                <Button size="icon" variant="outline" onClick={() => add(i.id, -1)} aria-label="Remove one"><Minus /></Button>
                <span className="tabular font-bold">{cart[i.id]}</span>
              </>}
              <Button size="icon" variant="electric" onClick={() => add(i.id, 1)} aria-label={`Add ${i.name}`}><Plus /></Button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 space-y-4 rounded-2xl border bg-card p-4 shadow-card">
        <h2 className="font-bold">Your visit</h2>
        {([["name", "Full name", "text"], ["phone", "Phone", "tel"], ["email", "Email", "email"], ["size", "Party size", "number"], ["date", "Date", "date"]] as const).map(([k, l, t]) => (
          <div key={k} className="space-y-1.5">
            <Label htmlFor={`po-${k}`}>{l}</Label>
            <Input id={`po-${k}`} type={t} value={f[k]} onChange={set(k)} required min={t === "number" ? 1 : t === "date" ? today() : undefined} max={t === "number" ? 30 : undefined} />
          </div>
        ))}
        <SlotPicker slug={data.r.slug} date={f.date} party={Number(f.size) || 2} value={f.time} onChange={setTime} />
        <div className="space-y-1.5">
          <Label>Notes for the kitchen</Label>
          <Input value={f.notes} onChange={set("notes")} placeholder="Allergies, dietary needs…" />
        </div>
      </div>

      <div className="mt-6 space-y-3 rounded-2xl border bg-card p-4 shadow-card">
        <h2 className="font-bold">Payment</h2>
        <div className="flex gap-2">
          {([["card", "Card", <CreditCard key="c" className="h-4 w-4" />], ["apple_pay", "Apple Pay", <ShieldCheck key="a" className="h-4 w-4" />]] as const).map(([v, l, icon]) => (
            <button key={v} onClick={() => setPay(v)} className={`flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${pay === v ? "border-electric bg-electric/10 text-electric" : "text-muted-foreground"}`}>{icon}{l}</button>
          ))}
        </div>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Food total (incl. tax & service)</dt><dd className="tabular">{money(withTax, cur)}</dd></div>
          <div className="flex justify-between font-semibold"><dt>Deposit due now ({ag.deposit_pct}%)</dt><dd className="tabular text-electric">{money(deposit, cur)}</dd></div>
          <div className="flex justify-between text-xs text-muted-foreground"><dt>Payable at the restaurant</dt><dd className="tabular">{money(withTax - deposit, cur)}</dd></div>
        </dl>
        <Button variant="electric" size="xl" className="w-full" disabled={!canSubmit || busy} onClick={submit}>
          {busy ? "Saving…" : `Hold booking · ${money(deposit, cur)} deposit due`}
        </Button>
        <p className="text-center text-[11px] text-muted-foreground">Online card payment is not switched on yet — no card is charged now. The kitchen only starts once your deposit is confirmed. Deposit is non-refundable once kitchen preparation begins.</p>
      </div>
    </div>
  );
}

type TrackData = {
  status: string;
  customer_name: string;
  booking_date: string;
  arrival_time: string;
  eta_time: string | null;
  eta_change_count: number;
  is_proximity_verified: boolean;
  pre_order_paid_amount: number;
  party_size: number;
  table_number: string | null;
  deposit_paid: boolean;
  order_number: number | null;
  order_status: string | null;
  order_total: number | null;
  order_items: { name: string; quantity: number; status: string }[];
};

function Track({ slug, reservationId: trackRef, cur }: { slug: string; reservationId: string; cur: string }) {
  const [reservationId = "", token = ""] = trackRef.split(".");
  const qc = useQueryClient();
  const [locating, setLocating] = useState(false);
  const [distance, setDistance] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ["guest-track", reservationId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("guest_track", { _reservation_id: reservationId, _token: token });
      if (error) throw error;
      return data as TrackData;
    },
    refetchInterval: 15000,
  });
  useEffect(() => {
    const t = setInterval(() => qc.invalidateQueries({ queryKey: ["guest-track", reservationId] }), 15000);
    return () => clearInterval(t);
  }, [qc, reservationId]);

  async function pushEta() {
    const current = q.data?.eta_time ? new Date(q.data.eta_time) : new Date(`${q.data?.booking_date}T${q.data?.arrival_time}`);
    const next = new Date(Math.min(current.getTime() + 15 * 60000, Date.now() + 15 * 60000));
    const { error } = await supabase.rpc("guest_update_eta", { _reservation_id: reservationId, _token: token, _new_eta: next.toISOString() });
    if (error) { toast.error(error.message); return; }
    toast.success("Restaurant notified — arriving 15 minutes later");
    qc.invalidateQueries({ queryKey: ["guest-track", reservationId] });
  }

  function verifyNearby() {
    if (!navigator.geolocation) { toast.error("Location sharing is not available on this device"); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        supabase.rpc("guest_verify_proximity", { _reservation_id: reservationId, _token: token, _lat: pos.coords.latitude, _lng: pos.coords.longitude })
          .then(({ error }) => {
            setLocating(false);
            if (error) { toast.error(error.message); const m = /([\d.]+) km away/.exec(error.message); if (m) setDistance(Number(m[1])); }
            else { setDistance(null); toast.success("Thanks! The kitchen has been notified you're nearby"); qc.invalidateQueries({ queryKey: ["guest-track", reservationId] }); }
          });
      },
      () => { setLocating(false); toast.error("We couldn't access your location — check browser permissions"); },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  if (q.isLoading) return <div className="grid min-h-screen place-items-center text-muted-foreground">Loading your booking…</div>;
  if (q.isError || !q.data) return <div className="p-8 text-center text-muted-foreground">We couldn't find that booking. Check your link and try again.</div>;
  const d = q.data;
  const eta = d.eta_time ? new Date(d.eta_time) : new Date(`${d.booking_date}T${d.arrival_time}`);
  const canChangeEta = d.eta_change_count < 1;
  const steps = ["incoming", "accepted", "preparing", "ready", "served"];
  const stepIdx = Math.max(0, steps.indexOf(d.order_status ?? "incoming"));

  return (
    <div className="space-y-5 p-4">
      <div className="rounded-2xl border bg-card p-5 text-center shadow-card">
        <CheckCircle2 className="mx-auto h-10 w-10 text-success" />
        <h2 className="mt-2 text-lg font-bold">Hi {d.customer_name.split(" ")[0]}, you're booked in</h2>
        <p className="tabular text-sm text-muted-foreground">{d.booking_date} · arrival {d.arrival_time.slice(0, 5)} · {d.party_size} guests{d.table_number ? ` · table ${d.table_number}` : ""}</p>{d.status === "cancelled" && <p className="mt-2 font-semibold text-destructive">This booking has been cancelled.</p>}
        <div className="tabular mt-4 text-3xl font-bold text-electric">{eta.toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}</div>
        <p className="text-xs text-muted-foreground">Live arrival ETA</p>
        {canChangeEta
          ? <Button variant="outline" className="mt-3" onClick={pushEta}>Running late? Push ETA +15 min</Button>
          : <p className="mt-3 text-xs text-muted-foreground">You've used your one ETA change.</p>}
      </div>

      <div className={`rounded-2xl border p-4 shadow-card ${d.is_proximity_verified ? "border-success/50 bg-success/10" : "bg-card"}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-semibold"><MapPin className="h-4 w-4 text-electric" />Proximity check</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {d.is_proximity_verified
                ? distance != null ? `Verified — you're ${distance.toFixed(1)}km away. Your food will be timed to your arrival.` : "Verified — your food will be timed to your arrival."
                : "Share your location when you're within 2km so the kitchen starts at the right moment."}
            </p>
          </div>
          {!d.is_proximity_verified && <Button variant="electric" onClick={verifyNearby} disabled={locating}>{locating ? "Locating…" : "Verify I'm Nearby"}</Button>}
        </div>
      </div>

      {d.order_number != null && (
        <div className="rounded-2xl border bg-card p-5 shadow-card">
          <div className="flex items-baseline justify-between">
            <h2 className="font-bold">Pre-order #{d.order_number}</h2>
            <span className="tabular text-sm text-muted-foreground">{money(d.order_total ?? 0, cur)}</span>
          </div>
          <div className="mt-4 flex items-center gap-1">
            {steps.map((s, i) => (
              <div key={s} className="flex flex-1 flex-col items-center gap-1">
                <div className={`h-1.5 w-full rounded-full ${i <= stepIdx ? "bg-electric" : "bg-muted"}`} />
                <span className={`text-[10px] capitalize ${i <= stepIdx ? "text-foreground" : "text-muted-foreground"}`}>{s === "incoming" ? "Received" : s}</span>
              </div>
            ))}
          </div>
          <ul className="mt-4 space-y-1 text-sm">
            {d.order_items.map((i, ix) => <li key={ix} className="flex justify-between"><span>{i.quantity}× {i.name}</span><span className="text-xs capitalize text-muted-foreground">{i.status}</span></li>)}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{d.deposit_paid ? <>Deposit paid: <span className="tabular font-semibold text-success">{money(d.pre_order_paid_amount, cur)}</span> — non-refundable once kitchen preparation begins.</> : <span className="font-semibold text-warning-foreground">Deposit not paid yet — the kitchen will not start your food until it is confirmed.</span>}</p>
        </div>
      )}
      {["pending", "confirmed"].includes(d.status) && <ManageBooking slug={slug} reservationId={reservationId} token={token} d={d} onChanged={() => qc.invalidateQueries({ queryKey: ["guest-track", reservationId] })} />}
    </div>
  );
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function SlotPicker({ slug, date, party, value, onChange }: { slug: string; date: string; party: number; value: string; onChange: (t: string) => void }) {
  const q = useQuery({
    queryKey: ["slots", slug, date, party],
    enabled: !!date && party >= 1 && party <= 30,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("guest_available_slots", { _slug: slug, _date: date, _party: party });
      if (error) throw error;
      return data ?? [];
    },
  });
  useEffect(() => {
    if (value && q.data && !q.data.some((x) => x.slot === value && x.available)) onChange("");
  }, [q.data, value, onChange]);
  return (
    <div className="space-y-1.5">
      <Label>Arrival time</Label>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Checking available times…</p>
        : q.isError ? <p className="text-sm text-destructive">Couldn't load times. <button type="button" className="underline" onClick={() => q.refetch()}>Try again</button></p>
        : !q.data?.length ? <p className="text-sm text-muted-foreground">No times available on this day — the restaurant may be closed. Try another date.</p>
        : <div className="grid grid-cols-4 gap-2">{q.data.map((x) => (
            <button key={x.slot} type="button" disabled={!x.available} onClick={() => onChange(x.slot)} aria-pressed={value === x.slot}
              className={`tabular rounded-lg border py-2 text-sm font-medium ${value === x.slot ? "border-electric bg-electric text-primary-foreground" : x.available ? "bg-card" : "cursor-not-allowed text-muted-foreground line-through opacity-50"}`}>{x.slot}</button>
          ))}</div>}
    </div>
  );
}

function ManageBooking({ slug, reservationId, token, d, onChanged }: { slug: string; reservationId: string; token: string; d: TrackData; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ date: d.booking_date, size: String(d.party_size), time: d.arrival_time.slice(0, 5) });
  const setTime = useCallback((time: string) => setF((x) => ({ ...x, time })), []);
  async function save() {
    if (!f.time) { toast.error("Choose an available time"); return; }
    setBusy(true);
    const { error } = await supabase.rpc("guest_modify_booking", { _reservation_id: reservationId, _token: token, _booking_date: f.date, _arrival_time: f.time, _party_size: Number(f.size) });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Booking updated"); setOpen(false); onChanged();
  }
  async function cancel() {
    if (!window.confirm("Cancel this booking? Your table will be released.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("guest_cancel_booking", { _reservation_id: reservationId, _token: token });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Booking cancelled"); onChanged();
  }
  async function copy() {
    await navigator.clipboard.writeText(window.location.href);
    toast.success("Link copied — keep it to manage your booking");
  }
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-5 shadow-card">
      <h2 className="font-bold">Manage booking</h2>
      <p className="text-xs text-muted-foreground">Keep this page's link — it's the only way to view or change your booking.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}>Copy my booking link</Button>
        {!d.deposit_paid && <Button variant="outline" onClick={() => setOpen((o) => !o)}>Change booking</Button>}
        <Button variant="outline" className="text-destructive" disabled={busy} onClick={cancel}>Cancel booking</Button>
      </div>
      {open && <div className="space-y-3 border-t pt-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="mb-date">Date</Label><Input id="mb-date" type="date" min={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="mb-size">Party size</Label><Input id="mb-size" type="number" min={1} max={30} value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} /></div>
        </div>
        <SlotPicker slug={slug} date={f.date} party={Number(f.size) || 2} value={f.time} onChange={setTime} />
        <Button variant="electric" className="w-full" disabled={busy} onClick={save}>Save changes</Button>
      </div>}
    </div>
  );
}

function BookForm({ slug, onBooked }: { slug: string; onBooked: (ref: string) => void }) {
  const [f, setF] = useState({ name: "", phone: "", email: "", size: "2", date: today(), time: "", req: "", diet: "", seat: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const setTime = useCallback((time: string) => setF((x) => ({ ...x, time })), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.time) { toast.error("Choose an available arrival time"); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("guest_book", {
      _slug: slug, _name: f.name.trim(), _phone: f.phone.trim(), _email: f.email.trim(), _party_size: Number(f.size),
      _booking_date: f.date, _arrival_time: f.time, _requests: f.req, _dietary: f.diet, _seating: f.seat,
    });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    const out = data as { reservation_id: string; guest_token: string };
    toast.success("You're booked in!");
    onBooked(`${out.reservation_id}.${out.guest_token}`);
  }

  return (
    <form onSubmit={submit} className="space-y-4 p-5">
      {([["size", "Party size", "number"], ["date", "Date", "date"]] as const).map(([k, l, t]) => (
        <div key={k} className="space-y-1.5">
          <Label htmlFor={`bk-${k}`}>{l}</Label>
          <Input id={`bk-${k}`} type={t} value={f[k]} onChange={set(k)} required min={t === "number" ? 1 : today()} max={t === "number" ? 30 : undefined} />
        </div>
      ))}
      <SlotPicker slug={slug} date={f.date} party={Number(f.size) || 2} value={f.time} onChange={setTime} />
      {([["name", "Full name", "text"], ["phone", "Phone", "tel"], ["email", "Email", "email"], ["diet", "Dietary notes", "text"], ["seat", "Seating preference", "text"], ["req", "Special requests", "text"]] as const).map(([k, l, t]) => (
        <div key={k} className="space-y-1.5">
          <Label htmlFor={`bk-${k}`}>{l}</Label>
          <Input id={`bk-${k}`} type={t} value={f[k]} onChange={set(k)} required={k === "name" || k === "phone"} maxLength={k === "req" ? 500 : 120} />
        </div>
      ))}
      <Button type="submit" variant="electric" size="xl" className="w-full" disabled={busy || !f.time}>{busy ? "Booking…" : "Confirm booking"}</Button>
    </form>
  );
}
