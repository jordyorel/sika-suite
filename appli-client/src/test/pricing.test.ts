import { describe, expect, it } from "vitest";

import { formatFcfa, orderTotal, subtotal } from "@/lib/pricing";

describe("order pricing", () => {
  const cart = [{ price: 5900, qty: 1 }];

  it("adds 1 000 FCFA delivery to a home-delivery order", () => {
    expect(orderTotal(cart, "livraison")).toBe(6900);
  });

  it("charges no delivery fee for pick-up or on-site orders", () => {
    expect(orderTotal(cart, "retrait")).toBe(5900);
    expect(orderTotal(cart, "surplace")).toBe(5900);
  });

  it("multiplies price by quantity", () => {
    expect(subtotal([{ price: 5000, qty: 2 }, { price: 15000, qty: 1 }])).toBe(25000);
  });

  it("formats amounts in FCFA with thousands spacing", () => {
    expect(formatFcfa(6900)).toBe("6 900 FCFA");
  });
});
