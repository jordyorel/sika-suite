// What the public API sends (src/modules/hospitality.js: menu, batchView, reviews).
export type Mode = 'table' | 'takeaway' | 'delivery';
export type Provider = 'mtn' | 'airtel';
export type PayId = 'counter' | Provider;
export interface Point { lat: number; lng: number }

export interface Product { id: string; categoryId: string; name: string; price: number; description: string; kind: string; photo: string | null; soldOut?: boolean; left?: number }
export interface Tier { km: number; fee: number; minutes: number }
export interface Zone { id: string; name: string; fee: number; minutes: number }
export interface Theme { primary?: string; background?: string }
export interface OnlineInfo {
  enabled?: boolean; open?: boolean; closesAt?: string | null; opensAt?: { today?: boolean; day: number; time: string } | null;
  takeaway?: boolean; delivery?: boolean; payOnPickup?: boolean; minOrder?: number; prepMinutes?: number;
  pricing?: 'zones' | 'distance'; zones?: Zone[]; origin?: Point | null; tiers?: Tier[];
}
export interface Menu {
  company: {
    name: string; currency: string; description: string; address: string; phone: string; hours: string; accentColor: string;
    location: Point | null; logo: string | null; cover: string | null; theme?: Theme | null; profile?: { type: string };
  };
  ordering: boolean; online?: OnlineInfo; onSite: boolean;
  tableModes: { takeaway?: boolean; delivery?: boolean } | null;
  popular?: string[]; sold?: Record<string, number>; collectCustomers: boolean;
  rating?: { average: number; count: number };
  payments?: Partial<Record<Provider, { label: string; merchant: string; name: string; ussd: string }>>;
  table: { name: string } | null;
  categories: { id: string; name: string }[];
  products: Product[];
}

export interface CartLine { productId: string; qty: number; note: string }
export interface Cart {
  lines: CartLine[]; tableId?: string | null; name?: string; phone?: string; sms?: boolean;
  mode?: Mode; tableMode?: Mode; pay?: PayId; zoneId?: string; address?: string; loc?: Point; locLabel?: string; landmark?: string;
}

export interface Payment {
  method: PayId; paid: boolean; provider?: Provider; label?: string; amount?: number; reference?: string;
  status?: 'pending' | 'confirmed' | 'rejected'; merchant?: string; merchantName?: string; ussd?: string;
}
export interface Refund { amount: number; method: string; reason: string; note: string; reference?: string }
export interface OrderDelivery {
  zone: string; address: string; label: string; landmark: string; fee: number; minutes: number; distanceKm: number | null;
  rider: string; location: Point | null; riderAt: Point | null;
}
export type ItemStatus = 'new' | 'preparing' | 'ready' | 'served' | 'cancelled';
/** A discount as the guest sees it: an offered item, a percentage or an amount. */
export interface Discount { kind: 'offer' | 'percent' | 'amount'; qty?: number; value?: number }
export interface OrderItem { productId: string | null; name: string; qty: number; unitPrice: number; note: string; status: ItemStatus; off?: number; discount?: Discount }
export type OrderStatus = 'received' | 'preparing' | 'ready' | 'on_the_way' | 'delivered' | 'served' | 'cancelled';
export interface Order {
  number: string; prep: 'kitchen' | 'bar' | 'both'; tableName: string | null; mode?: Mode; awaitingPayment: boolean; fromTable: string | null;
  delivery: OrderDelivery | null; createdAt: string; customerName: string; payment: Payment; status: OrderStatus;
  cancellable: boolean; canReview: boolean; review: { rating: number; comment: string } | null;
  cancelledByGuest: boolean; expiredUnpaid: boolean; refund: Refund | null; items: OrderItem[]; discount?: Discount & { amount: number }; total: number;
}
export interface SentOrder { key: string; number: string; tableName: string | null; mode?: Mode; at: string; total: number }
export interface Review { name: string; rating: number; comment: string; createdAt: string; reply?: { text: string } | null }
export interface Reviews { average: number; count: number; distribution: number[]; items: Review[]; cid: string }
