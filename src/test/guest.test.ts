import { describe, expect, it } from "vitest";
import { cartTotals, lineKey, unitPrice } from "@/lib/guest";

describe("guest cart", () => {
  it("adds modifier surcharges to the unit price", () => {
    const groups = [{ name: "Size", options: [{ name: "Large", price: 4 }, { name: "Small" }] }];
    expect(unitPrice(20, groups, [{ group: "Size", option: "Large" }])).toBe(24);
    expect(unitPrice(20, groups, [{ group: "Size", option: "Small" }])).toBe(20);
  });
  it("keeps different modifier choices as separate lines", () => {
    expect(lineKey("a", [{ group: "S", option: "L" }])).not.toBe(lineKey("a", []));
  });
  it("charges tax and service on the discounted amount", () => {
    expect(cartTotals(100, 10, 10, 5).total).toBe(103.5);
    expect(cartTotals(20, 50, 10, 0).total).toBe(0);
  });
});
