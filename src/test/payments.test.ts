import { describe, expect, it } from "vitest";
import { balanceAfter, depositFor, isMicroBalance, orderTotal, toCents } from "@/lib/payments";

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
  it("deposit shown uses the cent-rounded total like the server", () => {
    expect(orderTotal(33.33, 10, 5)).toBe(38.33);
    expect(depositFor(orderTotal(33.33, 10, 5), 50)).toBe(19.17);
  });
  it("balances under 50c are micro balances", () => {
    expect(isMicroBalance(0.49)).toBe(true);
    expect(isMicroBalance(0.5)).toBe(false);
    expect(isMicroBalance(0)).toBe(false);
  });
});
