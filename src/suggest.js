// What to offer a guest next to what they already ordered. No AI yet: it learns from the venue's own
// past orders. `suggest` is the only door in, so a smarter model can replace it later.

import { DRINK_KINDS } from './venue.js';

const isDrink = (p) => DRINK_KINDS.has(p.kind);

/**
 * Past orders, counted once. `orders` is a list of lists of product ids (one list per order).
 * `seen` counts the orders holding a product, `pairs` those holding two products together.
 */
export function learn(orders) {
  const seen = new Map();
  const pairs = new Map();
  let total = 0;
  for (const raw of orders) {
    const ids = [...new Set(raw.filter(Boolean))].slice(0, 25);
    if (!ids.length) continue;
    total += 1;
    for (const a of ids) {
      seen.set(a, (seen.get(a) || 0) + 1);
      if (!pairs.has(a)) pairs.set(a, new Map());
      const row = pairs.get(a);
      for (const b of ids) if (a !== b) row.set(b, (row.get(b) || 0) + 1);
    }
  }
  return { seen, pairs, total };
}

const PRIOR = 6; // past orders needed before a pair counts as much as plain popularity
const FLOOR = 0.02; // a new dish never sold yet keeps a small chance

/**
 * The products to offer, best first. Each one is scored on how often it went with the ordered items,
 * smoothed by how popular it is, then weighted by what the order lacks: a drink with a meal, a dish
 * with drinks, a side or a dessert rather than a second main course (told by its category and price).
 * @param {{ model: ReturnType<typeof learn>, products: {id, categoryId, kind, price, photo}[], items: string[], limit?: number }} input
 */
export function suggest({ model, products, items, limit = 8 }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const ordered = [...new Set(items)];
  const known = ordered.map((id) => byId.get(id)).filter(Boolean);
  const taken = new Set(ordered);
  const takenCats = new Set(known.map((p) => p.categoryId));
  const hasDrink = known.some(isDrink);
  const hasFood = known.some((p) => !isDrink(p));
  const meal = Math.max(0, ...known.filter((p) => !isDrink(p)).map((p) => p.price || 0));
  const scored = products.filter((p) => !taken.has(p.id)).map((p) => {
    const popular = Math.max(FLOOR, (model.seen.get(p.id) || 0) / Math.max(1, model.total));
    const links = ordered.map((id) => ((model.pairs.get(id)?.get(p.id) || 0) + PRIOR * popular) / ((model.seen.get(id) || 0) + PRIOR));
    let score = links.length ? links.reduce((s, x) => s + x, 0) / links.length : popular;
    score /= Math.sqrt(popular); // the venue's best seller must not win every time
    const drink = isDrink(p);
    if (drink && hasFood && !hasDrink) score *= 2;
    if (!drink && hasDrink && !hasFood) score *= 1.7;
    if (takenCats.has(p.categoryId)) score *= drink ? 0.8 : 0.45;
    if (!drink && meal && p.price >= meal * 0.6) score *= 0.5;
    if (!p.photo) score *= 0.8;
    return { p, score };
  });
  // One pick at a time: each category already in the list weighs less, so the row stays varied.
  const out = [];
  const perCat = new Map();
  while (out.length < limit && scored.length) {
    let best = 0;
    const value = (x) => x.score * 0.6 ** (perCat.get(x.p.categoryId) || 0);
    for (let i = 1; i < scored.length; i += 1) if (value(scored[i]) > value(scored[best])) best = i;
    const [{ p }] = scored.splice(best, 1);
    perCat.set(p.categoryId, (perCat.get(p.categoryId) || 0) + 1);
    out.push(p.id);
  }
  return out;
}
