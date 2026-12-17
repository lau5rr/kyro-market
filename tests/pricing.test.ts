import { describe, expect, it } from "vitest";
import { calculatePromoDiscount } from "../src/pricing";

describe("calculatePromoDiscount", () => {
  it("calculates a percentage discount using whole currency units", () => {
    expect(calculatePromoDiscount(2490, "percent", 10)).toBe(249);
  });
  it("caps fixed discounts at the subtotal", () => {
    expect(calculatePromoDiscount(500, "fixed", 900)).toBe(500);
  });
  it("caps percentage discounts at 100 percent", () => {
    expect(calculatePromoDiscount(1000, "percent", 150)).toBe(1000);
  });
  it("supports zero subtotal", () => {
    expect(calculatePromoDiscount(0, "fixed", 100)).toBe(0);
  });
  it("rejects invalid values", () => {
    expect(() => calculatePromoDiscount(-1, "fixed", 100)).toThrow();
    expect(() => calculatePromoDiscount(100, "percent", 0)).toThrow();
  });
});
