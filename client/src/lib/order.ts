// Words of the follow-up, by way of ordering and by place of preparation (kitchen, bar or both).
import { t, type Pair } from './core';
import type { Discount, ItemStatus, Menu, Mode, Order, OrderItem, Product } from './types';

export const STEPS: Record<Mode, Pair[]> = {
  table: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['Prête', 'Ready'], ['Servie', 'Served']],
  takeaway: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['Prête', 'Ready'], ['Retirée', 'Picked up']],
  delivery: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['En route', 'On the way'], ['Livrée', 'Delivered']],
};
export function stepIndex(o: Order) {
  const steps: Record<string, number> = (o.mode || 'table') === 'delivery'
    ? { received: 0, preparing: 1, ready: 1, on_the_way: 2, delivered: 3, served: 3 }
    : { received: 0, preparing: 1, ready: 2, served: 3 };
  return steps[o.status] ?? 0;
}
export const ITEM_STATUS: Record<ItemStatus, Pair> = {
  new: ['Reçu', 'Received'], preparing: ['En préparation', 'Preparing'], ready: ['Prêt', 'Ready'],
  served: ['Servi', 'Served'], cancelled: ['Annulé', 'Cancelled'],
};
type Texts = Record<string, [Pair, Pair]>;
const RECEIVED: [Pair, Pair] = [['Commande reçue', 'Order received'], ['Elle vient d’arriver en cuisine.', 'It has just reached the kitchen.']];
const DELIVERED: [Pair, Pair] = [['Livrée !', 'Delivered!'], ['Bon appétit, et merci pour votre commande.', 'Enjoy, and thank you for your order.']];
export const STATUS_TEXT: Record<Mode, Texts> = {
  table: {
    received: RECEIVED,
    preparing: [['En préparation', 'Being prepared'], ['Le chef s’occupe de votre commande.', 'The chef is on your order.']],
    ready: [['C’est prêt !', 'It’s ready!'], ['Le personnel arrive à votre table.', 'Staff are on their way to your table.']],
    served: [['Bon appétit !', 'Enjoy your meal!'], ['Merci d’avoir commandé depuis votre table.', 'Thank you for ordering from your table.']],
  },
  takeaway: {
    received: RECEIVED,
    preparing: [['En préparation', 'Being prepared'], ['Nous vous prévenons ici dès que c’est prêt.', 'We will tell you here as soon as it is ready.']],
    ready: [['Prête à retirer', 'Ready for pickup'], ['Présentez-vous au comptoir avec votre numéro de commande.', 'Come to the counter with your order number.']],
    served: [['Commande retirée', 'Picked up'], ['Bon appétit, et à bientôt !', 'Enjoy, and see you soon!']],
  },
  delivery: {
    received: RECEIVED,
    preparing: [['En préparation', 'Being prepared'], ['Le chef prépare votre commande.', 'The chef is preparing your order.']],
    ready: [['Prête, le livreur arrive', 'Ready, rider on the way in'], ['Votre commande attend son livreur.', 'Your order is waiting for its rider.']],
    on_the_way: [['En route', 'On the way'], ['Votre livreur arrive. Gardez votre téléphone à portée de main.', 'Your rider is coming. Keep your phone close.']],
    delivered: DELIVERED,
    served: DELIVERED,
  },
};
type Rule = [RegExp, string | ((m: string) => string)];
const PREP_WORDS: Record<string, Rule[]> = {
  bar: [
    [/^En cuisine$/, 'Au bar'], [/^Cooking$/, 'At the bar'],
    [/Le chef (s’occupe de|prépare) votre commande\./, 'Le barman prépare vos boissons.'], [/The chef is (on|preparing) your order\./, 'The bartender is making your drinks.'],
    [/Bon appétit !/, 'Santé !'], [/Enjoy your meal!/, 'Cheers!'],
    [/en cuisine/g, 'au bar'], [/La cuisine/g, 'Le bar'], [/la cuisine/g, 'le bar'], [/The kitchen/g, 'The bar'], [/the kitchen/g, 'the bar'],
  ],
  both: [
    [/^En cuisine$/, 'En préparation'], [/^Cooking$/, 'Being prepared'],
    [/Le chef (s’occupe de|prépare) votre commande\./, 'La cuisine et le bar préparent votre commande.'], [/The chef is (on|preparing) your order\./, 'The kitchen and the bar are preparing your order.'],
    [/arriver en cuisine\./, 'arriver en cuisine et au bar.'], [/reached the kitchen\./, 'reached the kitchen and the bar.'],
    [/partie en cuisine|part en cuisine/g, (m) => m.replace('en cuisine', 'en préparation')], [/La cuisine (ne|vient)/g, 'L’équipe $1'], [/la cuisine commence/g, 'la préparation commence'],
    [/The kitchen (has|just)/g, 'The team $1'], [/the kitchen starts/g, 'preparation starts'], [/goes to the kitchen|gone to the kitchen/g, (m) => m.replace('the kitchen', 'preparation')],
  ],
};
/** The texts are written for the kitchen; for drinks or a mix they are reworded here. */
export const forPrep = (prep: string | undefined, text: string) => (PREP_WORDS[prep || ''] || []).reduce((s, [re, to]) => s.replace(re, to as string), text);

/** Kinds made at the bar, as on the server (src/venue.js). */
const DRINKS = new Set(['drink', 'cocktail', 'beer', 'wine', 'spirit', 'soft', 'bottle']);
export const isDrink = (p?: Product) => DRINKS.has(p?.kind || '');
/** A bar or a nightclub: no dishes, so the page never speaks of “your meal”. */
export const drinksOnly = (menu: Menu) => ['bar', 'nightclub'].includes(menu.company.profile?.type || '');

/** Where each item is made: the venue's drinks at the bar, the rest in the kitchen. */
export function stationsOf(o: Order, products: Map<string, Product>) {
  const isBar = (i: OrderItem) => (o.prep === 'both' ? isDrink(products.get(i.productId || '')) : o.prep === 'bar');
  const live = o.items.filter((i) => i.status !== 'cancelled');
  const status = (list: OrderItem[]): ItemStatus => (list.every((i) => i.status === 'served') ? 'served'
    : list.every((i) => i.status === 'ready' || i.status === 'served') ? 'ready' : list.some((i) => i.status !== 'new') ? 'preparing' : 'new');
  return ([['kitchen', live.filter((i) => !isBar(i))], ['bar', live.filter(isBar)]] as const)
    .filter(([, items]) => items.length).map(([id, items]) => ({ id, items, status: status(items) }));
}

const PLACE_WORD = /^(table|carr[ée]|box|vip|salon|loge|bar|comptoir|terrasse|mange|banquette|piste|mezzanine)/i;
/** "Table 4", "Carré VIP 2": a name that already says what it is stays as it is. */
export function tableLabel(name?: string | null) {
  const n = String(name || '').trim();
  if (!n) return `${t('Table', 'Table')} —`;
  return PLACE_WORD.test(n) ? n : `${t('Table', 'Table')} ${n}`;
}
export const placeLabel = (o: { mode?: Mode; tableName?: string | null }) => (o.mode === 'delivery' ? t('Livraison', 'Delivery') : o.mode === 'takeaway' ? t('À emporter', 'Takeaway') : tableLabel(o.tableName));

/** "Offert", "1 offert", "Remise 10 %", "Remise" (same words as public/js/discount.js). */
export function cutLabel(d: Discount | undefined, qty = 0): string {
  if (!d) return '';
  if (d.kind === 'offer') return (d.qty ?? qty) < qty ? t(`${d.qty} offert${d.qty! > 1 ? 's' : ''}`, `${d.qty} free`) : t('Offert', 'Free');
  return d.kind === 'percent' ? t(`Remise ${d.value} %`, `${d.value}% off`) : t('Remise', 'Discount');
}
