export type DiscountType = "percent" | "fixed";

export function calculatePromoDiscount(subtotal: number, type: DiscountType, value: number): number {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new Error("Invalid subtotal");
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid discount value");
  if (type === "percent") return Math.min(subtotal, Math.floor(subtotal * Math.min(100, value) / 100));
  if (type === "fixed") return Math.min(subtotal, value);
  throw new Error("Unsupported discount type");
}
