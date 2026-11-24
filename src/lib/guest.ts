/** Guest web app helpers: cart lines with modifiers and the table trivia set. */

export type ModOption = { name: string; price?: number };
export type ModGroup = { name: string; required?: boolean; options: ModOption[] };
export type ChosenMod = { group: string; option: string };
export type CartLine = { key: string; menu_item_id: string; name: string; base: number; quantity: number; modifiers: ChosenMod[] };

export function modGroupsOf(json: unknown): ModGroup[] {
  if (!Array.isArray(json)) return [];
  return json.filter((g): g is ModGroup => !!g && typeof g === "object" && typeof (g as ModGroup).name === "string" && Array.isArray((g as ModGroup).options));
}

export function lineKey(id: string, mods: ChosenMod[]): string {
  return id + "|" + mods.map((m) => `${m.group}=${m.option}`).sort().join(",");
}

/** Unit price of a menu item including the chosen modifier surcharges. */
export function unitPrice(base: number, groups: ModGroup[], mods: ChosenMod[]): number {
  return mods.reduce((s, m) => {
    const opt = groups.find((g) => g.name === m.group)?.options.find((o) => o.name === m.option);
    return s + Number(opt?.price ?? 0);
  }, Number(base));
}

/** Totals after a discount: tax and service are charged on the discounted amount. */
export function cartTotals(subtotal: number, discount: number, taxPct: number, servicePct: number) {
  const net = Math.max(0, subtotal - Math.min(discount, subtotal));
  const tax = Math.round(net * taxPct) / 100;
  const service = Math.round(net * servicePct) / 100;
  return { net, tax, service, total: Math.round((net + tax + service) * 100) / 100 };
}

/** Answer indexes must match the key inside the guest_play_game database function. */
export const TRIVIA = [
  { q: "Which country does burrata cheese come from?", a: ["France", "Italy", "Spain", "Greece"] },
  { q: "What does 'al dente' mean?", a: ["Well done", "With sauce", "To the tooth", "Very hot"] },
  { q: "Which spirit is the base of an Espresso Martini?", a: ["Vodka", "Gin", "Rum", "Tequila"] },
  { q: "Tiramisu roughly translates to…", a: ["Sweet dream", "Coffee cake", "Little cloud", "Pick me up"] },
  { q: "Which grape is Barossa Valley most famous for?", a: ["Merlot", "Shiraz", "Pinot Noir", "Riesling"] },
] as const;

export const SPIN_SLOTS = ["Try again", "5% off", "10% off", "$5 off", "15% off", "$10 off"] as const;
