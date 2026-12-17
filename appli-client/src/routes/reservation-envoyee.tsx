import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarCheck, CarFront, CheckCircle2, Clock, MapPin, Plane, Users } from "lucide-react";

import { cta, ctaGhost } from "@/components/sika";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/reservation-envoyee")({
  validateSearch: (search: Record<string, unknown>): { type?: "table" | "voyage" | "vehicule" } =>
    search.type === "voyage" ? { type: "voyage" } : search.type === "vehicule" ? { type: "vehicule" } : { type: "table" },
  head: () => ({ meta: [{ title: "Demande envoyée | SIKA" }] }),
  component: ReservationSentPage,
});

function ReservationSentPage() {
  const { type = "table" } = Route.useSearch();
  const store = useStore();
  const venue = type === "table" ? store.reservations[0] : undefined;
  const trip = type === "voyage" || type === "vehicule" ? store.tripBookings[0] : undefined;
  const item = venue ?? trip;

  return (
    <div className="px-5 pt-12 pb-10">
      <div className="text-center">
        <span className="mx-auto flex size-20 items-center justify-center rounded-full bg-success text-primary-foreground"><CheckCircle2 className="size-11" /></span>
        <h1 className="mt-5 text-2xl font-extrabold">Demande envoyée</h1>
        <p className="mt-2 text-sm text-muted-foreground">Votre demande a été enregistrée. Elle reste en attente jusqu’à la réponse de l’établissement ou du partenaire.</p>
      </div>
      {venue ? (
        <div className="mt-7 rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <div className="font-extrabold">{venue.venue}</div>
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><CalendarCheck className="size-4 text-primary" />{venue.date} · {venue.time}</div>
          <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Users className="size-4 text-primary" />{venue.guests} personne(s)</div>
          <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">Référence : {venue.id}</div>
        </div>
      ) : null}
      {trip ? (
        <div className="mt-7 rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 font-extrabold">{type === "vehicule" ? <CarFront className="size-5 text-primary" /> : <Plane className="size-5 text-primary" />}{trip.title}</div>
          <p className="mt-2 text-sm text-muted-foreground">{trip.detail}</p>
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><CalendarCheck className="size-4 text-primary" />{trip.date}</div>
          <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">Référence : {trip.id}</div>
        </div>
      ) : null}
      {!item ? <p className="mt-6 rounded-xl bg-muted p-3 text-sm text-muted-foreground">La demande est enregistrée dans votre espace Mes réservations.</p> : null}
      <div className="mt-7 space-y-3">
        <Link to="/reservations" className={cta}>Voir mes réservations</Link>
        <Link to="/" className={ctaGhost}>Retour à l’accueil</Link>
      </div>
    </div>
  );
}
