import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { membershipQuery, money, settingsOf, type Membership, type Row } from "@/lib/tenant";
import { useLiveTables } from "@/lib/realtime";
import { categorySchema, menuSchema, restaurantSchema, validationMessage } from "@/lib/owner-validation";
import { STATIONS } from "@/lib/kds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium">{name}{children}</label>;
}
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const emptyItem = { name: "", description: "", category_id: null as string | null, price: 0, prep_time_mins: 10, station: "Main Kitchen" as Row<"menu_items">["station"], is_available: true, is_popular: false, allergens_array: [] as string[], dietary_tags_array: [] as string[], image_url: null as string | null, modifiers_json: [] as unknown };

export function MenuManagement({ m }: { m: Membership }) {
  const rid = m.restaurant_id, qc = useQueryClient();
  const [item, setItem] = useState<{ id?: string; value: typeof emptyItem } | null>(null);
  const [category, setCategory] = useState<{ id?: string; name: string; sort_order: number; is_active: boolean } | null>(null);
  const [mods, setMods] = useState("[]"), [busy, setBusy] = useState(false), [search, setSearch] = useState("");
  const [deleting, setDeleting] = useState<{ kind: "menu_items" | "menu_categories"; id: string; name: string } | null>(null);
  const q = useQuery({ queryKey: ["owner-menu", rid], queryFn: async () => {
    const [items, cats] = await Promise.all([
      supabase.from("menu_items").select("*").eq("restaurant_id", rid).order("name").limit(1000),
      supabase.from("menu_categories").select("*").eq("restaurant_id", rid).order("sort_order").limit(500),
    ]);
    if (items.error) throw items.error; if (cats.error) throw cats.error;
    return { items: items.data, cats: cats.data };
  }});
  useLiveTables(rid, ["menu_items"], [["owner-menu", rid]]);
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["owner-menu", rid] }); await qc.invalidateQueries({ queryKey: ["menu", rid] }); };
  async function saveItem(e: React.FormEvent) {
    e.preventDefault(); if (!item) return; setBusy(true);
    try {
      const value = menuSchema.parse({ ...item.value, modifiers_json: JSON.parse(mods) });
      const result = item.id ? await supabase.from("menu_items").update(value).eq("id", item.id).eq("restaurant_id", rid) : await supabase.from("menu_items").insert({ ...value, restaurant_id: rid });
      if (result.error) throw result.error;
      await refresh(); toast.success("Menu item saved"); setItem(null);
    } catch (err) { toast.error(validationMessage(err)); } finally { setBusy(false); }
  }
  async function saveCategory(e: React.FormEvent) {
    e.preventDefault(); if (!category) return; setBusy(true);
    try {
      const value = categorySchema.parse(category);
      const result = category.id ? await supabase.from("menu_categories").update(value).eq("id", category.id).eq("restaurant_id", rid) : await supabase.from("menu_categories").insert({ ...value, restaurant_id: rid });
      if (result.error) throw result.error;
      await refresh(); toast.success("Category saved"); setCategory(null);
    } catch (err) { toast.error(validationMessage(err)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!deleting) return; setBusy(true);
    try {
      const { error } = await supabase.from(deleting.kind).delete().eq("id", deleting.id).eq("restaurant_id", rid);
      if (error) throw error;
      await refresh(); toast.success("Deleted"); setDeleting(null);
    } catch (err) { toast.error(validationMessage(err)); } finally { setBusy(false); }
  }
  const update = (patch: Partial<typeof emptyItem>) => setItem(v => v ? { ...v, value: { ...v.value, ...patch } } : null);
  if (q.isLoading) return <p role="status">Loading menu…</p>;
  if (q.isError) return <div role="alert">Unable to load menu. <Button variant="outline" onClick={() => q.refetch()}>Retry</Button></div>;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center gap-3"><Input aria-label="Search menu items" className="max-w-sm" placeholder="Search menu…" value={search} onChange={e => setSearch(e.target.value)} /><Button variant="electric" onClick={() => { setMods("[]"); setItem({ value: { ...emptyItem } }); }}><Plus />Add Menu Item</Button><Button variant="outline" onClick={() => setCategory({ name: "", sort_order: q.data?.cats.length ?? 0, is_active: true })}><Plus />Add Category</Button></div>
    <section><h2 className="mb-3 font-semibold">Categories</h2><div className="flex flex-wrap gap-3">{q.data?.cats.map(c => <div key={c.id} className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2"><span>{c.name} {!c.is_active && "(hidden)"}</span><Button variant="ghost" size="icon" aria-label={`Edit category ${c.name}`} onClick={() => setCategory(c)}><Pencil /></Button><Button variant="ghost" size="icon" aria-label={`Delete category ${c.name}`} onClick={() => setDeleting({ kind: "menu_categories", id: c.id, name: c.name })}><Trash2 /></Button></div>)}{!q.data?.cats.length && <p className="text-muted-foreground">No categories yet.</p>}</div></section>
    <div className="overflow-x-auto border-y"><table className="w-full text-sm"><thead className="bg-muted text-left"><tr>{["Item", "Category", "Station", "Price", "Available", "Actions"].map(h => <th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{q.data?.items.filter(i => i.name.toLowerCase().includes(search.toLowerCase())).map(i => <tr key={i.id} className="border-t"><td className="p-3 font-medium">{i.name}</td><td className="p-3">{q.data?.cats.find(c => c.id === i.category_id)?.name ?? "Uncategorised"}</td><td className="p-3">{i.station}</td><td className="tabular p-3">{money(i.price, m.restaurants.currency)}</td><td className="p-3"><Switch aria-label={`Availability ${i.name}`} checked={i.is_available} disabled={busy} onCheckedChange={async v => { setBusy(true); const { error } = await supabase.from("menu_items").update({ is_available: v }).eq("id", i.id).eq("restaurant_id", rid); if (error) toast.error(error.message); else { await refresh(); toast.success("Availability updated"); } setBusy(false); }} /></td><td className="p-3"><div className="flex gap-1"><Button variant="ghost" size="icon" aria-label={`Edit item ${i.name}`} onClick={() => { setMods(JSON.stringify(i.modifiers_json, null, 2)); setItem({ id: i.id, value: { ...i, description: i.description ?? "" } }); }}><Pencil /></Button><Button variant="ghost" size="icon" aria-label={`Delete item ${i.name}`} onClick={() => setDeleting({ kind: "menu_items", id: i.id, name: i.name })}><Trash2 /></Button></div></td></tr>)}</tbody></table>{!q.data?.items.length && <p className="p-6 text-muted-foreground">No menu items yet.</p>}</div>
    <Dialog open={!!item} onOpenChange={v => !v && setItem(null)}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{item?.id ? "Edit Menu Item" : "Add Menu Item"}</DialogTitle></DialogHeader>{item && <form onSubmit={saveItem} className="grid gap-4 sm:grid-cols-2"><Field name="Item name"><Input required maxLength={120} value={item.value.name} onChange={e => update({ name: e.target.value })} /></Field><Field name="Category"><select className={selectClass} value={item.value.category_id ?? ""} onChange={e => update({ category_id: e.target.value || null })}><option value="">Uncategorised</option>{q.data?.cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field name="Description"><Textarea value={item.value.description} onChange={e => update({ description: e.target.value })} /></Field><Field name="Image URL"><Input type="url" value={item.value.image_url ?? ""} onChange={e => update({ image_url: e.target.value || null })} /></Field><Field name="Price"><Input type="number" min={0} max={100000} step="0.01" required value={item.value.price} onChange={e => update({ price: Number(e.target.value) })} /></Field><Field name="Prep time (minutes)"><Input type="number" min={0} max={240} required value={item.value.prep_time_mins} onChange={e => update({ prep_time_mins: Number(e.target.value) })} /></Field><Field name="Kitchen station"><select className={selectClass} value={item.value.station} onChange={e => update({ station: e.target.value as typeof emptyItem.station })}>{STATIONS.map(s => <option key={s}>{s}</option>)}</select></Field><Field name="Allergens (comma separated)"><Input value={item.value.allergens_array.join(", ")} onChange={e => update({ allergens_array: e.target.value.split(",").map(v => v.trim()).filter(Boolean) })} /></Field><Field name="Dietary tags (comma separated)"><Input value={item.value.dietary_tags_array.join(", ")} onChange={e => update({ dietary_tags_array: e.target.value.split(",").map(v => v.trim()).filter(Boolean) })} /></Field><Field name="Modifier groups (JSON)"><Textarea value={mods} onChange={e => setMods(e.target.value)} /></Field><Field name="Available"><Switch checked={item.value.is_available} onCheckedChange={v => update({ is_available: v })} /></Field><Field name="Popular"><Switch checked={item.value.is_popular} onCheckedChange={v => update({ is_popular: v })} /></Field><Button type="submit" variant="electric" disabled={busy} className="sm:col-span-2">{busy ? "Saving…" : "Save Menu Item"}</Button></form>}</DialogContent></Dialog>
    <Dialog open={!!category} onOpenChange={v => !v && setCategory(null)}><DialogContent><DialogHeader><DialogTitle>{category?.id ? "Edit Category" : "Add Category"}</DialogTitle></DialogHeader>{category && <form onSubmit={saveCategory} className="space-y-4"><Field name="Category name"><Input required value={category.name} onChange={e => setCategory({ ...category, name: e.target.value })} /></Field><Field name="Sort order"><Input type="number" min={0} max={9999} required value={category.sort_order} onChange={e => setCategory({ ...category, sort_order: Number(e.target.value) })} /></Field><Field name="Active"><Switch checked={category.is_active} onCheckedChange={v => setCategory({ ...category, is_active: v })} /></Field><Button type="submit" variant="electric" disabled={busy}>{busy ? "Saving…" : "Save Category"}</Button></form>}</DialogContent></Dialog>
    <Dialog open={!!deleting} onOpenChange={v => !v && setDeleting(null)}><DialogContent><DialogHeader><DialogTitle>Delete {deleting?.name}?</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">Existing orders are preserved. Items referenced by order history cannot be deleted; mark them unavailable instead. Move items before deleting their category.</p><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Confirm Delete"}</Button></div></DialogContent></Dialog>
  </div>;
}

const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export function RestaurantSettings({ m }: { m: Membership }) {
  const qc = useQueryClient(), r = m.restaurants, settings = settingsOf(r);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: r.name, address: r.address ?? "", currency: r.currency, tax_rate: r.tax_rate, service_charge_pct: r.service_charge_pct, latitude: typeof settings["latitude"] === "number" ? String(settings["latitude"]) : "", longitude: typeof settings["longitude"] === "number" ? String(settings["longitude"]) : "", preorder_deposit_pct: settings["preorder_deposit_pct"] === 100 ? 100 : 50, auto_flag_no_show: settings["auto_flag_no_show"] === true, hours: Object.fromEntries(days.map(d => [d, typeof settings["hours"] === "object" && settings["hours"] !== null && d in settings["hours"] ? String((settings["hours"] as Record<string, unknown>)[d]) : "closed"])) });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      if (!f.latitude.trim() || !f.longitude.trim()) throw new Error("Enter the restaurant’s real latitude and longitude");
      const parsed = restaurantSchema.parse({ ...f, latitude: Number(f.latitude), longitude: Number(f.longitude) });
      const { latitude, longitude, preorder_deposit_pct, hours, ...restaurant } = parsed;
      const { error } = await supabase.from("restaurants").update({ ...restaurant, settings_json: { ...settings, latitude, longitude, preorder_deposit_pct, hours, gps_proximity_hold: true, auto_flag_no_show: f.auto_flag_no_show } as Row<"restaurants">["settings_json"] }).eq("id", m.restaurant_id);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: membershipQuery.queryKey }); toast.success("Restaurant settings saved");
    } catch (err) { toast.error(validationMessage(err)); } finally { setBusy(false); }
  }
  return <form onSubmit={save} className="space-y-8"><section><h2 className="mb-4 text-lg font-semibold">Restaurant</h2><div className="grid gap-4 sm:grid-cols-2"><Field name="Restaurant name"><Input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field><Field name="Address"><Input value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></Field><Field name="Currency"><select className={selectClass} value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })}>{["AUD", "USD", "GBP", "EUR", "NZD", "CAD"].map(c => <option key={c}>{c}</option>)}</select></Field><Field name="Tax rate (%)"><Input type="number" min={0} max={100} step="0.01" value={f.tax_rate} onChange={e => setF({ ...f, tax_rate: Number(e.target.value) })} /></Field><Field name="Service charge (%)"><Input type="number" min={0} max={100} step="0.01" value={f.service_charge_pct} onChange={e => setF({ ...f, service_charge_pct: Number(e.target.value) })} /></Field></div></section>
    <section className="border-t pt-6"><h2 className="mb-4 text-lg font-semibold">Location & Pre-order Protection</h2><div className="grid gap-4 sm:grid-cols-2"><Field name="Latitude"><Input type="number" step="any" min={-90} max={90} required value={f.latitude} onChange={e => setF({ ...f, latitude: e.target.value })} /></Field><Field name="Longitude"><Input type="number" step="any" min={-180} max={180} required value={f.longitude} onChange={e => setF({ ...f, longitude: e.target.value })} /></Field><Field name="Required pre-order deposit"><select className={selectClass} value={f.preorder_deposit_pct} onChange={e => setF({ ...f, preorder_deposit_pct: Number(e.target.value) })}><option value={50}>50%</option><option value={100}>100%</option></select></Field><Field name="Auto-flag repeat no-shows"><Switch checked={f.auto_flag_no_show} onCheckedChange={v => setF({ ...f, auto_flag_no_show: v })} /></Field></div><p className="mt-3 text-sm text-muted-foreground">GPS proximity hold is required: pre-orders need a confirmed Stripe deposit and verification within 2 km before preparation or seating.</p></section>
    <section className="border-t pt-6"><h2 className="mb-4 text-lg font-semibold">Operating Hours</h2><div className="grid gap-4 sm:grid-cols-2">{days.map(d => <Field key={d} name={d.toUpperCase()}><Input required pattern="closed|([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="12:00-22:00 or closed" value={f.hours[d] ?? "closed"} onChange={e => setF({ ...f, hours: { ...f.hours, [d]: e.target.value } })} /></Field>)}</div></section>
    <section className="border-t pt-6"><h2 className="mb-2 font-semibold">Stripe deposits</h2><p className="text-sm text-warning-foreground">Stripe is not connected. Pre-order checkout is unavailable; no deposits are recorded as paid.</p></section><Button type="submit" variant="electric" disabled={busy}>{busy ? "Saving…" : "Save Restaurant Settings"}</Button>
  </form>;
}
const SOURCES = [["", "Direct link"], ["website", "Restaurant website"], ["gmb", "Google Business Profile"], ["instagram", "Instagram / social"], ["qr", "Printed QR code"]] as const;
export function GuestLinkPanel({ m }: { m: Membership }) {
  const [source, setSource] = useState<string>("website");
  const [mode, setMode] = useState<"book" | "preorder" | "">("book");
  const base = typeof window === "undefined" ? "" : window.location.origin;
  const params = new URLSearchParams();
  if (mode) params.set("mode", mode);
  if (source) { params.set("utm_source", source); params.set("utm_medium", source === "qr" ? "print" : "referral"); }
  const url = `${base}/guest/${m.restaurants.slug}${params.toString() ? `?${params}` : ""}`;
  async function copy() { await navigator.clipboard.writeText(url); toast.success("Booking link copied"); }
  return <section className="space-y-4 rounded-xl border bg-card p-5">
    <div><h2 className="text-lg font-semibold">Guest Booking Link & QR / Share</h2><p className="text-sm text-muted-foreground">Paste this on your website, your Google Business Profile "Book" button or social bios. The source tag shows where bookings came from.</p></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field name="Where will you share it?"><select className={selectClass} value={source} onChange={e => setSource(e.target.value)}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      <Field name="Opens on"><select className={selectClass} value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="book">Book a table</option><option value="preorder">Book & pre-order food</option><option value="">Menu</option></select></Field>
    </div>
    <div className="flex flex-col gap-2 sm:flex-row"><Input readOnly aria-label="Guest booking link" value={url} onFocus={e => e.currentTarget.select()} className="font-mono text-xs" /><Button type="button" variant="electric" onClick={copy}>Copy link</Button><Button type="button" variant="outline" asChild><a href={url} target="_blank" rel="noreferrer">Open</a></Button></div>
    <img alt="QR code for the booking link" width={160} height={160} className="rounded border bg-white p-2" src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(url)}`} />
  </section>;
}
