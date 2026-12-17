import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, Clock, Users } from "lucide-react";

import { cta, TopBar, WithNav } from "@/components/sika";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/reservations")({
  head: () => seo("Mes réservations", "Retrouvez vos demandes de table, transport et voyage."),
  component: ReservationsPage,
});

function ReservationsPage() {
  const { reservations, tripBookings } = useStore();
  const empty = reservations.length === 0 && tripBookings.length === 0;
  return (
    <WithNav>
      <TopBar title="Mes réservations" />
      <div className="px-4 pt-3">
        {empty ? (
          <div className="py-16 text-center">
            <CalendarDays className="mx-auto size-12 text-muted-foreground" />
            <h2 className="mt-4 font-extrabold">Aucune réservation</h2>
            <p className="mt-1 text-sm text-muted-foreground">Vos demandes de table, transport et voyage apparaîtront ici.</p>
            <Link to="/lounge" className={cn(cta, "mt-6")}>Découvrir les lounges</Link>
          </div>
        ) : (
          <div className="space-y-6">
            {reservations.length > 0 ? (
              <section>
                <h2 className="mb-3 font-extrabold">Tables & sorties</h2>
                <ul className="space-y-3">
                  {reservations.map((reservation) => (
                    <li key={reservation.id}><Link to="/reservation/$id" params={{ id: reservation.id }} className="block rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                      <div className="flex items-start justify-between gap-3"><div><div className="font-extrabold">{reservation.venue}</div><div className="mt-1 text-xs text-muted-foreground">{reservation.id}</div></div><span className="rounded-full bg-gold/20 px-2.5 py-1 text-[11px] font-bold text-gold-foreground">{reservation.status === "pending" ? "En attente" : reservation.status === "confirmed" ? "Confirmée" : "Annulée"}</span></div>
                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground"><span className="flex items-center gap-1"><CalendarDays className="size-4" />{reservation.date}</span><span className="flex items-center gap-1"><Clock className="size-4" />{reservation.time}</span><span className="flex items-center gap-1"><Users className="size-4" />{reservation.guests} personnes</span></div>
                      {reservation.note ? <p className="mt-3 text-sm">{reservation.note}</p> : null}
                      <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">À confirmer par l’établissement · {reservation.phone}</div>
                    </Link></li>
                  ))}
                </ul>
              </section>
            ) : null}
            {tripBookings.length > 0 ? (
              <section>
                <h2 className="mb-3 font-extrabold">Transports, voyages & véhicules</h2>
                <ul className="space-y-3">
                  {tripBookings.map((booking) => (
                    <li key={booking.id}><Link to="/reservation/$id" params={{ id: booking.id }} className="block rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="font-extrabold">{booking.title}</div><div className="mt-1 text-xs text-muted-foreground">{booking.id}</div></div><span className="rounded-full bg-gold/20 px-2.5 py-1 text-[11px] font-bold text-gold-foreground">{booking.status === "pending" ? "En attente" : booking.status === "confirmed" ? "Confirmée" : "Annulée"}</span></div>
                      <p className="mt-2 text-sm text-muted-foreground">{booking.detail}</p>
                      <div className="mt-3 flex items-center justify-between gap-3 text-sm"><span className="flex items-center gap-1 text-muted-foreground"><CalendarDays className="size-4" />{booking.date}</span><span className="font-extrabold text-primary">{booking.kind === "vehicle" ? "Devis à confirmer" : formatFcfa(booking.price)}</span></div>
                      <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">{booking.name} · {booking.phone} · {booking.payment} · {booking.status === "pending" ? "En attente du partenaire." : booking.status === "confirmed" ? "Confirmée par le partenaire." : "Demande annulée."}</div>
                    </Link></li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </WithNav>
  );
}
