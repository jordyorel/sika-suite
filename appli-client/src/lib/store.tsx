import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { getDish, type PaymentId } from "./data";
import { orderTotal, subtotal, type OrderMode } from "./pricing";

export type CartLine = { id: string; qty: number };
export type OrderSource = "app" | "qr";
export type OrderStatus = "pending" | "accepted" | "preparing" | "in_delivery" | "delivered" | "cancelled";
export type Order = {
  id: string;
  total: number;
  payment: string;
  mode: OrderMode;
  source: OrderSource;
  lines: CartLine[];
  status: OrderStatus;
  address: string;
  instructions: string;
  phone: string;
  createdAt: string;
};
export type SavedAddress = {
  id: string;
  label: string;
  address: string;
  instructions: string;
  phone: string;
};
export type NotificationItem = {
  id: string;
  title: string;
  text: string;
  createdAt: string;
  read: boolean;
};
export type CustomerReview = {
  id: string;
  target: string;
  rating: number;
  comment: string;
  createdAt: string;
};
export type CustomerPreferences = {
  pushNotifications: boolean;
  promotions: boolean;
  location: boolean;
};
export type Ticket = {
  id: string;
  eventId: string;
  name: string;
  qty: number;
  code?: string;
  status?: "valid" | "used";
  buyerPhone?: string;
  purchasedAt?: string;
};
export type VenueReservation = {
  id: string;
  venue: string;
  kind: "lounge" | "nightclub";
  name: string;
  phone: string;
  date: string;
  time: string;
  guests: number;
  note: string;
  status: "pending" | "confirmed" | "cancelled";
};
export type TripBooking = {
  id: string;
  kind: "bus" | "train" | "taxi" | "flight" | "hotel" | "stay" | "vehicle";
  title: string;
  detail: string;
  date: string;
  price: number;
  name: string;
  phone: string;
  payment: string;
  status: "pending" | "confirmed" | "cancelled";
};

type State = {
  cart: CartLine[];
  mode: OrderMode;
  orderSource: OrderSource;
  address: string;
  instructions: string;
  payment: PaymentId;
  order: Order | null;
  orders: Order[];
  savedAddresses: SavedAddress[];
  profileName: string;
  profileEmail: string;
  notifications: NotificationItem[];
  reviews: CustomerReview[];
  preferences: CustomerPreferences;
  tickets: Ticket[];
  reservations: VenueReservation[];
  tripBookings: TripBooking[];
  customerPhone: string;
  favorites: string[];
  city: string;
};

const initial: State = {
  cart: [],
  mode: "livraison",
  orderSource: "app",
  address: "Avenue de la Paix, Mpila",
  instructions: "",
  payment: "mtn",
  order: null,
  orders: [],
  savedAddresses: [],
  profileName: "",
  profileEmail: "",
  notifications: [
    { id: "welcome", title: "Bienvenue sur SIKA", text: "Découvrez les restaurants, événements, sorties et voyages disponibles.", createdAt: "2026-12-17T00:00:00.000Z", read: false },
    { id: "deal-poulet", title: "Bonne affaire", text: "-30 % sur le poulet braisé au restaurant Le Palais.", createdAt: "2026-12-17T00:00:00.000Z", read: false },
  ],
  reviews: [],
  preferences: { pushNotifications: true, promotions: true, location: true },
  tickets: [],
  reservations: [],
  tripBookings: [],
  customerPhone: "",
  favorites: [],
  city: "Brazzaville",
};

type Store = State & {
  count: number;
  lines: { id: string; qty: number; price: number }[];
  sub: number;
  total: number;
  set: (patch: Partial<State>) => void;
  add: (id: string) => void;
  setQty: (id: string, qty: number) => void;
  placeOrder: (paymentLabel: string) => void;
  addTickets: (tickets: { id: string; eventId: string; name: string; qty: number }[], buyerPhone?: string) => void;
  markTicketUsed: (code: string) => void;
  addReservation: (reservation: Omit<VenueReservation, "id" | "status">) => void;
  addTripBooking: (booking: Omit<TripBooking, "id" | "status">) => void;
  toggleFavorite: (id: string) => void;
  setOrderStatus: (id: string, status: OrderStatus) => void;
  addAddress: (address: Omit<SavedAddress, "id">) => void;
  removeAddress: (id: string) => void;
  updateProfile: (name: string, email: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  addReview: (review: Omit<CustomerReview, "id" | "createdAt">) => void;
  setReservationStatus: (id: string, status: VenueReservation["status"]) => void;
  setTripBookingStatus: (id: string, status: TripBooking["status"]) => void;
  updatePreferences: (preferences: Partial<CustomerPreferences>) => void;
};

const Ctx = createContext<Store | null>(null);
const KEY = "sika-demo";

function makeNotification(title: string, text: string): NotificationItem {
  return {
    id: `NOT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    title,
    text,
    createdAt: new Date().toISOString(),
    read: false,
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const [loaded, setLoaded] = useState(false);

  // Browser storage is read after mount so the server and first client render match.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<State>;
        const normalizeOrder = (value: Order): Order => ({
          ...value,
          status: value.status ?? "pending",
          source: value.source ?? "app",
          address: value.address ?? parsed.address ?? initial.address,
          instructions: value.instructions ?? parsed.instructions ?? "",
          phone: value.phone ?? parsed.customerPhone ?? "",
          createdAt: value.createdAt ?? new Date().toISOString(),
        });
        const legacyOrder = parsed.order ? normalizeOrder(parsed.order) : null;
        const savedOrders = Array.isArray(parsed.orders) ? parsed.orders.map(normalizeOrder) : legacyOrder ? [legacyOrder] : [];
        setState({
          ...initial,
          ...parsed,
          order: legacyOrder,
          orders: savedOrders,
          payment: parsed.payment === "airtel" ? "airtel" : "mtn",
          orderSource: parsed.orderSource === "qr" ? "qr" : initial.orderSource,
          savedAddresses: parsed.savedAddresses ?? [],
          notifications: parsed.notifications ?? initial.notifications,
          reviews: parsed.reviews ?? [],
          preferences: parsed.preferences ?? initial.preferences,
          favorites: parsed.favorites ?? [],
          reservations: parsed.reservations ?? [],
          tripBookings: parsed.tripBookings ?? [],
          tickets: parsed.tickets ?? [],
        });
      }
    } catch {
      // ignore unreadable storage
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) window.localStorage.setItem(KEY, JSON.stringify(state));
  }, [state, loaded]);

  const store = useMemo<Store>(() => {
    const lines = state.cart.flatMap((l) => {
      const dish = getDish(l.id);
      return dish ? [{ id: l.id, qty: l.qty, price: dish.price }] : [];
    });
    const set = (patch: Partial<State>) => setState((s) => ({ ...s, ...patch }));
    return {
      ...state,
      lines,
      count: lines.reduce((n, l) => n + l.qty, 0),
      sub: subtotal(lines),
      total: orderTotal(lines, state.mode),
      set,
      add: (id) =>
        setState((s) => {
          const found = s.cart.find((l) => l.id === id);
          return {
            ...s,
            cart: found
              ? s.cart.map((l) => (l.id === id ? { ...l, qty: l.qty + 1 } : l))
              : [...s.cart, { id, qty: 1 }],
          };
        }),
      setQty: (id, qty) =>
        setState((s) => ({
          ...s,
          cart:
            qty <= 0
              ? s.cart.filter((l) => l.id !== id)
              : s.cart.map((l) => (l.id === id ? { ...l, qty } : l)),
        })),
      placeOrder: (paymentLabel) =>
        setState((s) => {
          const priced = s.cart.flatMap((l) => {
            const dish = getDish(l.id);
            return dish ? [{ price: dish.price, qty: l.qty }] : [];
          });
          const createdOrder: Order = {
            id: `SIKA-${Math.floor(100000 + Math.random() * 900000)}`,
            total: orderTotal(priced, s.mode),
            payment: paymentLabel,
            mode: s.mode,
            source: s.orderSource,
            lines: s.cart,
            status: "pending",
            address: s.address,
            instructions: s.instructions,
            phone: s.customerPhone,
            createdAt: new Date().toISOString(),
          };
          return {
            ...s,
            order: createdOrder,
            orders: [createdOrder, ...s.orders],
            orderSource: "app",
            notifications: [makeNotification("Commande enregistrée", `Votre commande ${createdOrder.id} a été transmise au restaurant.`), ...s.notifications],
            cart: [],
          };
        }),
      addTickets: (tickets, buyerPhone = state.customerPhone) =>
        setState((s) => {
          const issued = tickets.flatMap((ticket) =>
            Array.from({ length: ticket.qty }, (_, index) => {
              const stamp = Date.now().toString(36).toUpperCase();
              const random = Math.random().toString(36).slice(2, 7).toUpperCase();
              const code = `SIKA-${stamp}-${random}-${index + 1}`;
              return {
                ...ticket,
                id: `${ticket.id}-${stamp}-${index + 1}`,
                qty: 1,
                code,
                status: "valid" as const,
                buyerPhone,
                purchasedAt: new Date().toISOString(),
              };
            }),
          );
          return {
            ...s,
            customerPhone: buyerPhone,
            tickets: [...issued, ...s.tickets],
            notifications: issued.length ? [makeNotification("Billets émis", `${issued.length} billet(s) ont été ajoutés à votre espace Mes billets.`), ...s.notifications] : s.notifications,
          };
        }),
      markTicketUsed: (code) =>
        setState((s) => ({
          ...s,
          tickets: s.tickets.map((ticket) =>
            ticket.code === code ? { ...ticket, status: "used" as const } : ticket,
          ),
        })),
      addReservation: (reservation) =>
        setState((s) => ({
          ...s,
          reservations: [
            {
              ...reservation,
              id: `RES-${Date.now().toString(36).toUpperCase()}`,
              status: "pending",
            },
            ...s.reservations,
          ],
          notifications: [makeNotification("Demande de réservation envoyée", `Votre demande chez ${reservation.venue} est en attente de confirmation.`), ...s.notifications],
        })),
      addTripBooking: (booking) =>
        setState((s) => ({
          ...s,
          tripBookings: [
            {
              ...booking,
              id: `TRP-${Date.now().toString(36).toUpperCase()}`,
              status: "pending",
            },
            ...s.tripBookings,
          ],
          customerPhone: booking.phone,
          notifications: [makeNotification("Demande de voyage envoyée", `Votre demande pour ${booking.title} attend la confirmation du partenaire.`), ...s.notifications],
        })),
      toggleFavorite: (id) =>
        setState((s) => ({
          ...s,
          favorites: s.favorites.includes(id)
            ? s.favorites.filter((favorite) => favorite !== id)
            : [...s.favorites, id],
        })),
      setOrderStatus: (id, status) =>
        setState((s) => {
          const orders = s.orders.map((item) => item.id === id ? { ...item, status } : item);
          const order = s.order?.id === id ? { ...s.order, status } : s.order;
          const statusText = status === "accepted" ? "Le restaurant a accepté votre commande." : status === "preparing" ? "Votre commande est en préparation." : status === "in_delivery" ? "Votre commande est en route." : status === "delivered" ? "Votre commande est terminée." : status === "cancelled" ? "Votre commande a été annulée." : "Votre commande est en attente.";
          return { ...s, orders, order, notifications: [makeNotification("Mise à jour de commande", statusText), ...s.notifications] };
        }),
      addAddress: (address) =>
        setState((s) => ({
          ...s,
          savedAddresses: [
            { ...address, id: `ADR-${Date.now().toString(36).toUpperCase()}` },
            ...s.savedAddresses.filter((item) => !(item.label === address.label && item.address === address.address)),
          ],
        })),
      removeAddress: (id) =>
        setState((s) => ({ ...s, savedAddresses: s.savedAddresses.filter((address) => address.id !== id) })),
      updateProfile: (name, email) =>
        setState((s) => ({ ...s, profileName: name, profileEmail: email })),
      markNotificationRead: (id) =>
        setState((s) => ({ ...s, notifications: s.notifications.map((item) => item.id === id ? { ...item, read: true } : item) })),
      markAllNotificationsRead: () =>
        setState((s) => ({ ...s, notifications: s.notifications.map((item) => ({ ...item, read: true })) })),
      addReview: (review) =>
        setState((s) => ({
          ...s,
          reviews: [{ ...review, id: `REV-${Date.now().toString(36).toUpperCase()}`, createdAt: new Date().toISOString() }, ...s.reviews],
        })),
      setReservationStatus: (id, status) =>
        setState((s) => ({
          ...s,
          reservations: s.reservations.map((item) => item.id === id ? { ...item, status } : item),
          notifications: [makeNotification("Mise à jour de réservation", status === "cancelled" ? "Votre demande de réservation a été annulée." : "Le statut de votre réservation a été mis à jour."), ...s.notifications],
        })),
      setTripBookingStatus: (id, status) =>
        setState((s) => ({
          ...s,
          tripBookings: s.tripBookings.map((item) => item.id === id ? { ...item, status } : item),
          notifications: [makeNotification("Mise à jour de voyage", status === "cancelled" ? "Votre demande de transport ou voyage a été annulée." : "Le statut de votre demande de voyage a été mis à jour."), ...s.notifications],
        })),
      updatePreferences: (preferences) =>
        setState((s) => ({ ...s, preferences: { ...s.preferences, ...preferences } })),
    };
  }, [state]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const store = useContext(Ctx);
  if (!store) throw new Error("useStore must be used inside StoreProvider");
  return store;
}
