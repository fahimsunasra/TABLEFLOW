import { describe, expect, it } from "vitest";
import { balanceAfter, depositFor, toCents } from "@/lib/payments";

describe("payments", () => {
  it("charges 50% deposit by default and 100% when configured", () => {
    expect(depositFor(80, 50)).toBe(40);
    expect(depositFor(80, 100)).toBe(80);
    expect(depositFor(80, 0)).toBe(40);
  });
  it("balance is total minus deposit and earlier payments, never negative", () => {
    expect(balanceAfter(120, 40)).toBe(80);
    expect(balanceAfter(120, 40, 80)).toBe(0);
    expect(balanceAfter(30, 40)).toBe(0);
  });
  it("converts to cents", () => expect(toCents(12.345)).toBe(1235));
});
