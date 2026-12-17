import { createFileRoute, Link } from "@tanstack/react-router";
import { QrCode, Ticket } from "lucide-react";
import { useState } from "react";

import { cta, WithNav } from "@/components/sika";
import { getEvent } from "@/lib/data";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/mes-billets")({
  head: () => seo("Mes billets", "Retrouvez vos billets SIKA et leurs références de contrôle."),
  component: MyTicketsPage,
});

function MyTicketsPage() {
  const { tickets, customerPhone } = useStore();
  const [tab, setTab] = useState<"valid" | "used">("valid");
  const visible = tickets.filter((ticket) => (ticket.status ?? "valid") === tab);

  return (
    <WithNav>
      <h1 className="px-4 pt-6 text-2xl font-extrabold">Mes billets</h1>
      <p className="px-4 text-sm text-muted-foreground">
        {customerPhone ? `Compte lié au +242 ${customerPhone}` : "Vos billets et réservations SIKA"}
      </p>

      <div className="mx-4 mt-5 grid grid-cols-2 rounded-full bg-muted p-1">
        {([{ id: "valid", label: "À venir" }, { id: "used", label: "Utilisés" }] as const).map((item) => (
          <button key={item.id} type="button" onClick={() => setTab(item.id)} className={cn("rounded-full py-2 text-sm font-bold", tab === item.id ? "bg-card text-primary shadow-card" : "text-muted-foreground")}>
            {item.label} ({tickets.filter((ticket) => (ticket.status ?? "valid") === item.id).length})
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center px-8 py-16 text-center">
          <Ticket className="size-12 text-muted-foreground" />
          <h2 className="mt-4 text-lg font-bold">{tab === "valid" ? "Aucun billet à venir" : "Aucun billet utilisé"}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{tab === "valid" ? "Vos billets achetés apparaîtront ici." : "Les billets scannés à l’entrée apparaîtront ici."}</p>
          {tab === "valid" ? <Link to="/billets" className={cn(cta, "mt-6 w-auto")}>Découvrir les événements</Link> : null}
        </div>
      ) : (
        <ul className="space-y-3 px-4 pt-5">
          {visible.map((ticket) => {
            const event = getEvent(ticket.eventId);
            return (
              <li key={ticket.id} className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
                <Link to="/billet/$id" params={{ id: ticket.id }} className="block p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-extrabold">{event?.title ?? "Événement SIKA"}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{event?.date ?? "Date à confirmer"}</div>
                      <div className="mt-2 text-sm font-bold text-primary">{ticket.name}</div>
                    </div>
                    <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-bold", tab === "valid" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>
                      {tab === "valid" ? "Valide" : "Utilisé"}
                    </span>
                  </div>
                  <div className="mt-4 flex items-center gap-3 border-t border-dashed border-border pt-3">
                    <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                      <QrCode className="size-10" strokeWidth={1.4} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Référence du billet</div>
                      <div className="break-all font-mono text-sm font-extrabold">{ticket.code ?? ticket.id}</div>
                      <div className="mt-1 text-xs text-muted-foreground">Présentez cette référence au contrôle.</div>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </WithNav>
  );
}
