import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle2, QrCode, Ticket } from "lucide-react";

import { cta, ctaGhost } from "@/components/sika";
import { getEvent } from "@/lib/data";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/achat-termine")({
  validateSearch: (search: Record<string, unknown>): { count?: number; payment?: string } => ({
    ...(typeof search.count === "string" ? { count: Number(search.count) } : typeof search.count === "number" ? { count: search.count } : {}),
    ...(typeof search.payment === "string" ? { payment: search.payment } : {}),
  }),
  head: () => ({ meta: [{ title: "Achat terminé | SIKA" }] }),
  component: TicketPurchaseSuccessPage,
});

function TicketPurchaseSuccessPage() {
  const { count = 1, payment = "Paiement démo" } = Route.useSearch();
  const tickets = useStore().tickets.slice(0, Math.max(1, Math.min(20, count)));
  return (
    <div className="px-5 pt-10 pb-10">
      <div className="text-center">
        <span className="mx-auto flex size-20 items-center justify-center rounded-full bg-success text-primary-foreground"><CheckCircle2 className="size-11" /></span>
        <h1 className="mt-5 text-2xl font-extrabold">Vos billets sont prêts !</h1>
        <p className="mt-2 text-sm text-muted-foreground">L’étape de paiement a été simulée. Aucun montant réel n’a été débité.</p>
        <div className="mt-3 text-xs text-muted-foreground">Moyen choisi : {payment}</div>
      </div>
      <div className="mt-7 space-y-3">
        {tickets.map((ticket) => {
          const event = getEvent(ticket.eventId);
          return (
            <Link key={ticket.id} to="/billet/$id" params={{ id: ticket.id }} className="block rounded-2xl border border-border/60 bg-card p-4 shadow-card">
              <div className="flex items-start gap-3"><span className="flex size-11 items-center justify-center rounded-xl bg-secondary text-primary"><Ticket className="size-6" /></span><span className="min-w-0 flex-1"><span className="block font-extrabold">{event?.title ?? "Événement SIKA"}</span><span className="block text-xs text-muted-foreground">{ticket.name}</span><span className="mt-1 block break-all font-mono text-xs font-bold">{ticket.code ?? ticket.id}</span></span><QrCode className="size-5 text-primary" /></div>
              <span className="mt-3 block text-right text-xs font-bold text-primary">Ouvrir le billet →</span>
            </Link>
          );
        })}
      </div>
      {tickets.length === 0 ? <p className="mt-5 rounded-xl bg-muted p-3 text-sm text-muted-foreground">Les billets ne sont pas disponibles dans cet appareil. Consultez votre espace Mes billets.</p> : null}
      <Link to="/mes-billets" className={cta}>Voir tous mes billets</Link>
      <Link to="/" className={`${ctaGhost} mt-3`}>Retour à l’accueil</Link>
    </div>
  );
}
