import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Bell,
  ChevronRight,
  CircleHelp,
  CreditCard,
  Compass,
  Heart,
  MapPin,
  MessageSquareText,
  ShoppingBag,
  Settings,
  Ticket,
  CalendarCheck,
} from "lucide-react";

import { card, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/moi")({
  head: () => seo("Moi", "Votre profil, commandes, billets, réservations et moyens de paiement."),
  component: ProfilePage,
});

const rows = [
  { label: "Mes favoris", icon: Heart, tone: "text-primary", to: "/favoris" },
  { label: "Carnet d’adresses", icon: MapPin, tone: "text-success", to: "/adresses" },
  { label: "Moyens de paiement", icon: CreditCard, tone: "text-orange", to: "/moyens-paiement" },
  { label: "Notifications", icon: Bell, tone: "text-orange", to: "/notifications" },
  { label: "Aide & support", icon: CircleHelp, tone: "text-sky", to: "/aide" },
  { label: "Découvrir", icon: Compass, tone: "text-violet", to: "/decouvrir" },
  { label: "Mes avis", icon: MessageSquareText, tone: "text-violet", to: "/mes-avis" },
  { label: "Paramètres", icon: Settings, tone: "text-muted-foreground", to: "/parametres" },
] as const;

function ProfilePage() {
  const { order, orders, tickets, reservations, tripBookings, customerPhone, favorites, profileName, notifications, savedAddresses } = useStore();
  const unreadNotifications = notifications.filter((item) => !item.read).length;
  const ticketCount = tickets.length;
  const reservationCount = reservations.length + tripBookings.length;

  return (
    <WithNav>
      <div className="flex items-center gap-3 px-4 pt-8">
        <img src={img.avatar} alt="" width={128} height={128} className="size-16 rounded-full object-cover" />
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold">{profileName || "Mon compte SIKA"}</h1>
          <p className="text-sm text-muted-foreground">{customerPhone ? `+242 ${customerPhone}` : "Connectez-vous pour retrouver vos achats"}</p>
          <Link to={customerPhone ? "/profil" : "/connexion"} className="mt-1 inline-flex text-xs font-bold text-primary">{customerPhone ? "Modifier mes informations" : "Se connecter"}</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 px-4 pt-6">
        <Link to="/commandes" className={cn(card, "p-4")}>
          <ShoppingBag className="size-6 text-orange" />
          <div className="mt-2 font-bold">Mes commandes</div>
          <div className="text-sm text-muted-foreground">{orders.length || (order ? 1 : 0)} commande(s) enregistrée(s)</div>
        </Link>
        <Link to="/mes-billets" className={cn(card, "p-4")}>
          <Ticket className="size-6 text-primary" />
          <div className="mt-2 font-bold">Mes billets</div>
          <div className="text-sm text-muted-foreground">{ticketCount} billet{ticketCount > 1 ? "s" : ""}</div>
        </Link>
        <Link to="/reservations" className={cn(card, "col-span-2 flex items-center gap-3 p-4")}>
          <CalendarCheck className="size-6 text-violet" />
          <span className="min-w-0 flex-1"><span className="block font-bold">Mes réservations</span><span className="block text-sm text-muted-foreground">Tables, transports, voyages et véhicules</span></span>
          <span className="font-extrabold text-primary">{reservationCount}</span>
          <ChevronRight className="size-5 text-muted-foreground" />
        </Link>
      </div>

      <h2 className="px-4 pt-7 text-sm font-extrabold uppercase tracking-wider text-muted-foreground">Mon espace</h2>
      <ul className="mt-2 divide-y divide-border border-y border-border">
        {rows.map((item) => (
          <li key={item.label}>
            <Link to={item.to} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-4 font-semibold">
              <item.icon className={cn("size-5", item.tone)} />
              {item.label}
              {item.to === "/notifications" && unreadNotifications > 0 ? <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] text-primary-foreground">{unreadNotifications}</span> : null}
              {item.to === "/adresses" && savedAddresses.length > 0 ? <span className="text-xs text-muted-foreground">{savedAddresses.length}</span> : null}
              <ChevronRight className="size-5 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
      <p className="px-4 pt-5 text-xs text-muted-foreground">{favorites.length} favori(s) enregistré(s) sur cet appareil.</p>
    </WithNav>
  );
}
