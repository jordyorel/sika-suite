import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, MapPin, QrCode, Ticket as TicketIcon } from "lucide-react";

import { cta, ctaGhost, EmptyState, TopBar } from "@/components/sika";
import { getEvent } from "@/lib/data";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/billet/$id")({
  head: () => ({ meta: [{ title: "Mon billet | SIKA" }] }),
  component: TicketDetailsPage,
});

function TicketDetailsPage() {
  const { id } = Route.useParams();
  const ticket = useStore().tickets.find((item) => item.id === id);
  if (!ticket) return <EmptyState title="Billet introuvable" text="Ce billet n’est pas présent dans les billets enregistrés sur cet appareil." />;
  const event = getEvent(ticket.eventId);
  const used = ticket.status === "used";

  return (
    <div className="pb-8">
      <TopBar title="Mon billet" subtitle={ticket.code ?? ticket.id} />
      <div className="px-4 pt-3">
        <div className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-card">
          {event ? <img src={event.image} alt={event.title} width={900} height={500} className="aspect-[16/8] w-full object-cover" /> : null}
          <div className="p-4">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-xs font-bold uppercase tracking-wider text-primary">Billet électronique</div><h1 className="mt-1 text-xl font-extrabold">{event?.title ?? "Événement SIKA"}</h1></div><span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", used ? "bg-muted text-muted-foreground" : "bg-success/15 text-success")}>{used ? "Déjà utilisé" : "Valide"}</span></div>
            <div className="mt-4 space-y-3 border-t border-dashed border-border pt-4 text-sm">
              <div className="flex items-center gap-2"><TicketIcon className="size-4 text-primary" />{ticket.name}</div>
              <div className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" />{event?.date ?? "Date à confirmer"}</div>
              <div className="flex items-center gap-2"><MapPin className="size-4 text-primary" />{event?.place ?? "Lieu à confirmer"}</div>
            </div>
          </div>
          <div className="border-t border-dashed border-border bg-muted/40 p-5 text-center">
            <div className="mx-auto flex size-28 items-center justify-center rounded-2xl bg-card text-primary shadow-card"><QrCode className="size-24" strokeWidth={1.1} /></div>
            <div className="mt-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Référence unique du billet</div>
            <div className="mt-1 break-all font-mono text-sm font-extrabold">{ticket.code ?? ticket.id}</div>
            <p className="mt-2 text-xs text-muted-foreground">Présentez ce billet à l’entrée. L’équipe de contrôle doit vérifier la référence et son statut avant de valider l’accès.</p>
          </div>
        </div>
        {!used ? <p className="mt-4 rounded-xl bg-secondary p-3 text-xs text-secondary-foreground">Arrivez avec votre billet accessible sur votre téléphone. Une référence déjà utilisée ne peut pas être validée une deuxième fois.</p> : null}
        <Link to="/mes-billets" className={cn(cta, "mt-5")}>Retour à mes billets</Link>
        <Link to="/billets" className={cn(ctaGhost, "mt-3")}>Découvrir d’autres événements</Link>
      </div>
    </div>
  );
}
