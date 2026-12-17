import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, CarFront, Clock, MapPin, Phone, Plane, Users } from "lucide-react";
import { toast } from "sonner";

import { cta, ctaGhost, TopBar } from "@/components/sika";
import { formatFcfa } from "@/lib/pricing";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/reservation/$id")({
  head: () => ({ meta: [{ title: "Détail de réservation | SIKA" }] }),
  component: ReservationDetailsPage,
});

function ReservationDetailsPage() {
  const { id } = Route.useParams();
  const store = useStore();
  const venue = store.reservations.find((item) => item.id === id);
  const trip = store.tripBookings.find((item) => item.id === id);

  if (!venue && !trip) {
    return <div className="px-5 pt-12"><TopBar title="Réservation" /><div className="mt-8 text-center"><h2 className="font-extrabold">Réservation introuvable</h2><p className="mt-2 text-sm text-muted-foreground">Cette demande n’est pas disponible sur cet appareil.</p><Link to="/reservations" className={cn(cta, "mt-6")}>Mes réservations</Link></div></div>;
  }

  const status = venue?.status ?? trip?.status ?? "pending";
  const statusLabel = status === "pending" ? "En attente de confirmation" : status === "confirmed" ? "Confirmée" : "Annulée";
  const canCancel = status === "pending";

  return (
    <div className="pb-8">
      <TopBar title="Détail de réservation" subtitle={id} />
      <div className="space-y-4 px-4 pt-3">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-violet">Statut</div>
          <div className="mt-1 text-lg font-extrabold">{statusLabel}</div>
          <p className="mt-1 text-xs text-muted-foreground">Le partenaire doit confirmer la demande avant qu’elle soit définitive.</p>
        </div>

        {venue ? (
          <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
            <div className="font-extrabold">{venue.venue}</div>
            <div className="mt-1 text-xs text-muted-foreground">{venue.kind === "lounge" ? "Lounge / bar" : "Boîte de nuit"} · {venue.id}</div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" />{venue.date}</div>
              <div className="flex items-center gap-2"><Clock className="size-4 text-primary" />{venue.time}</div>
              <div className="flex items-center gap-2"><Users className="size-4 text-primary" />{venue.guests} personne(s)</div>
              <div className="flex items-center gap-2"><Phone className="size-4 text-primary" />{venue.phone}</div>
            </div>
            {venue.note ? <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">Précisions : {venue.note}</p> : null}
          </section>
        ) : null}

        {trip ? (
          <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
            <div className="flex items-center gap-2 font-extrabold">{trip.kind === "vehicle" ? <CarFront className="size-5 text-primary" /> : <Plane className="size-5 text-primary" />}{trip.title}</div>
            <p className="mt-2 text-sm text-muted-foreground">{trip.detail}</p>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" />{trip.date}</div>
              <div className="flex items-center gap-2"><Phone className="size-4 text-primary" />{trip.phone}</div>
              <div className="flex items-center justify-between border-t border-border pt-3 font-extrabold"><span>{trip.kind === "vehicle" ? "Tarif" : "Prix indicatif"}</span><span className="text-primary">{trip.kind === "vehicle" ? "À confirmer" : formatFcfa(trip.price)}</span></div>
              <div className="text-xs text-muted-foreground">Moyen de paiement souhaité : {trip.payment}. Aucun débit réel effectué.</div>
            </div>
          </section>
        ) : null}

        {canCancel ? (
          <button type="button" className={ctaGhost} onClick={() => {
            if (venue) store.setReservationStatus(venue.id, "cancelled");
            if (trip) store.setTripBookingStatus(trip.id, "cancelled");
            toast.success("Demande annulée sur cet appareil.");
          }}>Annuler la demande</button>
        ) : null}
        <Link to="/reservations" className={cta}>Retour à mes réservations</Link>
      </div>
    </div>
  );
}
