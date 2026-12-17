import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CalendarDays, Clock, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, TopBar } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

type Kind = "lounge" | "nightclub";

export const Route = createFileRoute("/reservation")({
  validateSearch: (search: Record<string, unknown>): { venue?: string; kind?: Kind } => ({
    ...(typeof search.venue === "string" ? { venue: search.venue } : {}),
    ...(search.kind === "lounge" || search.kind === "nightclub" ? { kind: search.kind } : {}),
  }),
  head: () => seo("Réserver une table", "Envoyez une demande de réservation dans un lounge ou une boîte de nuit."),
  component: VenueReservationPage,
});

function VenueReservationPage() {
  const { venue = "Établissement SIKA", kind = "lounge" } = Route.useSearch();
  const { addReservation, customerPhone, set } = useStore();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(customerPhone);
  const [date, setDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [time, setTime] = useState("20:00");
  const [guests, setGuests] = useState("2");
  const [note, setNote] = useState("");

  const submit = () => {
    if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 8) {
      toast.error("Renseignez votre nom et un numéro de téléphone valide.");
      return;
    }
    addReservation({
      venue,
      kind,
      name: name.trim(),
      phone: phone.replace(/\D/g, ""),
      date,
      time,
      guests: Number(guests),
      note: note.trim(),
    });
    set({ customerPhone: phone.replace(/\D/g, "") });
    toast.success("Votre demande a été enregistrée.");
    void navigate({ to: "/reservation-envoyee", search: { type: "table" } });
  };

  return (
    <div className="pb-28">
      <TopBar title="Réservation" subtitle={venue} />
      <div className="px-4 pt-3">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-violet">{kind === "lounge" ? "Lounge" : "Boîte de nuit"}</div>
          <h1 className="mt-1 text-xl font-extrabold">{venue}</h1>
          <p className="mt-1 text-sm text-muted-foreground">Choisissez votre créneau et envoyez votre demande à l’établissement.</p>
        </div>

        <div className="mt-5 space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm font-bold">Nom et prénom</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Votre nom" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-bold">Téléphone</span>
            <input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+242 06 000 00 00" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-sm font-bold"><CalendarDays className="size-4" /> Date</span>
              <input type="date" min={new Date().toISOString().slice(0, 10)} value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-3 text-sm outline-hidden" />
            </label>
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-sm font-bold"><Clock className="size-4" /> Heure</span>
              <input type="time" value={time} onChange={(event) => setTime(event.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-3 text-sm outline-hidden" />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 flex items-center gap-1 text-sm font-bold"><Users className="size-4" /> Nombre de personnes</span>
            <select value={guests} onChange={(event) => setGuests(event.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden">
              {Array.from({ length: 12 }, (_, index) => String(index + 1)).map((value) => <option key={value} value={value}>{value} personne{value === "1" ? "" : "s"}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-bold">Précisions (facultatif)</span>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Préférence de table, occasion spéciale…" className="w-full resize-none rounded-xl border border-border bg-card px-3 py-3 text-sm outline-hidden" />
          </label>
        </div>
        <p className="mt-4 rounded-xl bg-muted p-3 text-xs text-muted-foreground">La demande reste en attente jusqu’à la confirmation de l’établissement. Aucun paiement n’est débité dans cette version de démonstration.</p>
      </div>
      <BottomAction><button type="button" className={cta} onClick={submit}>Envoyer la demande</button></BottomAction>
    </div>
  );
}
