import { expect, it } from "vitest";
import { stripeOptions, plans, csv } from "../lib/commerce";
it("falls back only on a null account", () => {
  expect(stripeOptions(null)).toEqual({});
  expect(stripeOptions("acct_abc123")).toEqual({
    stripeAccount: "acct_abc123",
  });
  expect(() => stripeOptions("")).toThrow();
});
it("protects spreadsheet cells and preserves cents", () => {
  expect(csv([["=cmd", 'a,"b"', 25.01]])).toBe('"\'=cmd","a,""b""","25.01"');
});
it("offers monthly Australian pricing", () =>
  expect(Object.values(plans)).toEqual([99, 149, 249]));
