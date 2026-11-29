import { z } from "zod";

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  sort_order: z.number().int().min(0).max(9999),
  is_active: z.boolean(),
});

export const menuSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  category_id: z.string().uuid().nullable(),
  price: z.number().finite().min(0).max(100000),
  prep_time_mins: z.number().int().min(0).max(240),
  station: z.enum(["Main Kitchen", "Grill", "Starters", "Desserts", "Bar"]),
  is_available: z.boolean(), is_popular: z.boolean(),
  allergens_array: z.array(z.string().trim().min(1).max(80)).max(30),
  dietary_tags_array: z.array(z.string().trim().min(1).max(80)).max(30),
  image_url: z.string().url().refine(v => v.startsWith("https://"), "Use an HTTPS image URL").nullable(),
  modifiers_json: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    options: z.array(z.object({ name: z.string().trim().min(1).max(80), price: z.number().finite().min(0).max(10000) })).min(1).max(30),
  })).max(20),
});

export const hoursSchema = z.record(z.string().refine(v => v === "closed" || /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/.test(v), "Hours must be HH:MM-HH:MM or closed"));
export const restaurantSchema = z.object({
  name: z.string().trim().min(1).max(120), address: z.string().trim().max(500),
  currency: z.enum(["AUD", "USD", "GBP", "EUR", "NZD", "CAD"]),
  tax_rate: z.number().finite().min(0).max(100), service_charge_pct: z.number().finite().min(0).max(100),
  latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180),
  preorder_deposit_pct: z.union([z.literal(50), z.literal(100)]),
  hours: hoursSchema,
});

export function validationMessage(error: unknown) {
  if (error instanceof z.ZodError) return error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join(" · ");
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return "Unable to save. Try again.";
}