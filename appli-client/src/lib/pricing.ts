export type OrderMode = "livraison" | "retrait" | "surplace";

/** Delivery fee in FCFA, charged only for home delivery. */
export const DELIVERY_FEE = 1000;

export type PricedLine = { price: number; qty: number };

export function subtotal(lines: PricedLine[]): number {
  return lines.reduce((sum, l) => sum + l.price * l.qty, 0);
}

export function deliveryFee(mode: OrderMode): number {
  return mode === "livraison" ? DELIVERY_FEE : 0;
}

export function orderTotal(lines: PricedLine[], mode: OrderMode): number {
  const sub = subtotal(lines);
  return sub === 0 ? 0 : sub + deliveryFee(mode);
}

export function formatFcfa(n: number): string {
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} FCFA`;
}
