import { createFileRoute } from "@tanstack/react-router";
import { BadgeCheck, Search, ShieldCheck, Ticket, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { TopBar, WithNav } from "@/components/sika";
import { getEvent } from "@/lib/data";
import { useStore } from "@/lib/store";
import { QrCameraScanner } from "@/components/qr-camera-scanner";
import { cn } from "@/lib/utils";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/validation-billets")({
  head: () => seo("Contrôle des billets", "Vérifiez une référence et évitez la réutilisation d’un billet."),
  component: TicketValidationPage,
});

function TicketValidationPage() {
  const { tickets, markTicketUsed } = useStore();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const normalized = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!normalized) return [];
    return tickets.filter((ticket) =>
      [ticket.code, ticket.id, ticket.buyerPhone].some((value) => value?.toLowerCase().includes(normalized)),
    );
  }, [tickets, normalized]);
  const active = matches.find((ticket) => ticket.code === selected || ticket.id === selected);

  return (
    <WithNav>
      <TopBar title="Contrôle des billets" />
      <div className="px-4 pt-2">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="flex items-center gap-2 font-extrabold text-violet"><ShieldCheck className="size-5" /> Espace de contrôle</div>
          <p className="mt-1 text-sm text-muted-foreground">Saisissez la référence lue sur le billet ou recherchez le numéro de téléphone du participant. La validation porte toujours sur un billet précis.</p>
        </div>
        <div className="mt-5"><QrCameraScanner onDetected={(value) => { setQuery(value); setSelected(null); }} /></div>
        <label className="mt-5 block">
          <span className="mb-1 block text-sm font-bold">Référence du billet ou téléphone</span>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3">
            <Search className="size-5 text-muted-foreground" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); setSelected(null); }} placeholder="SIKA-… ou 06…" className="min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
          </div>
        </label>

        {!normalized ? (
          <div className="mt-8 text-center text-sm text-muted-foreground">Les billets trouvés s’afficheront ici.</div>
        ) : matches.length === 0 ? (
          <div className="mt-5 flex items-center gap-2 rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive"><XCircle className="size-5" /> Aucun billet correspondant.</div>
        ) : (
          <div className="mt-5 space-y-2">
            <h2 className="font-extrabold">{matches.length} billet(s) trouvé(s)</h2>
            {matches.map((ticket) => {
              const event = getEvent(ticket.eventId);
              const used = ticket.status === "used";
              return (
                <button key={ticket.id} type="button" onClick={() => setSelected(ticket.code ?? ticket.id)} className={cn("w-full rounded-xl border p-3 text-left", selected === (ticket.code ?? ticket.id) ? "border-primary bg-primary/5" : "border-border bg-card")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{event?.title ?? "Événement SIKA"}</span>
                    <span className={cn("rounded-full px-2 py-1 text-[10px] font-bold", used ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success")}>{used ? "Déjà utilisé" : "Valide"}</span>
                  </div>
                  <div className="mt-1 text-sm text-muted-foreground">{ticket.name} · {ticket.buyerPhone ? `+242 ${ticket.buyerPhone}` : "Acheteur non renseigné"}</div>
                  <div className="mt-1 break-all font-mono text-xs">{ticket.code ?? ticket.id}</div>
                </button>
              );
            })}
          </div>
        )}

        {active ? (
          <div className="mt-5 rounded-2xl border border-border p-4">
            {active.status === "used" ? (
              <div className="flex items-center gap-2 font-extrabold text-destructive"><XCircle className="size-5" /> Billet déjà utilisé : entrée refusée.</div>
            ) : (
              <>
                <div className="flex items-center gap-2 font-extrabold text-success"><BadgeCheck className="size-5" /> Billet valide</div>
                <p className="mt-1 text-sm text-muted-foreground">Vérifiez le nom de l’événement et la catégorie avant de confirmer l’entrée.</p>
                <button type="button" className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 font-bold text-primary-foreground" onClick={() => { markTicketUsed(active.code ?? active.id); setSelected(null); setQuery(""); toast.success("Billet marqué comme utilisé."); }}>
                  <Ticket className="size-5" /> Valider l’entrée
                </button>
              </>
            )}
          </div>
        ) : null}

        <p className="mt-6 rounded-xl bg-muted p-3 text-xs text-muted-foreground">Prototype local : les données de démonstration sont stockées sur cet appareil. La synchronisation réelle avec le compte organisateur et le scan caméra seront connectés au service de validation lors de la mise en place du backend.</p>
      </div>
    </WithNav>
  );
}
