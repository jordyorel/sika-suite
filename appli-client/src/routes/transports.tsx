import { createFileRoute, Link } from "@tanstack/react-router";
import { Bus, CalendarDays, CarTaxiFront, Clock3, MapPin, TrainFront, Users } from "lucide-react";
import { useEffect, useState } from "react";

import { cta, IconTile, ServiceBar, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/transports")({
  validateSearch: (search: Record<string, unknown>): { kind?: "bus" | "train" | "taxi" } => {
    const selected = kinds.find((item) => item.id === search["kind"]);
    return selected ? { kind: selected.id } : {};
  },
  head: () => seo("Transports", "Recherchez un trajet en bus, train ou taxi et préparez votre réservation."),
  component: TransportPage,
});

const kinds = [
  { id: "bus", label: "Bus", icon: Bus, tone: "sky" },
  { id: "train", label: "Train", icon: TrainFront, tone: "primary" },
  { id: "taxi", label: "Taxi/VTC", icon: CarTaxiFront, tone: "orange" },
] as const;

function TransportPage() {
  const { kind: initialKind } = Route.useSearch();
  const [kind, setKind] = useState<(typeof kinds)[number]["id"]>(initialKind ?? "bus");
  useEffect(() => {
    if (initialKind) {
      setKind(initialKind);
      setSearched(false);
    }
  }, [initialKind]);
  const [origin, setOrigin] = useState("Brazzaville");
  const [destination, setDestination] = useState("Pointe-Noire");
  const [date, setDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [passengers, setPassengers] = useState("1");
  const [searched, setSearched] = useState(false);

  const resultRows = kind === "bus"
    ? [{ time: "07:30", price: 12000, title: "Départ du matin", detail: "Autocar · 1 bagage inclus" }, { time: "19:00", price: 14000, title: "Départ du soir", detail: "Autocar · Sièges confort" }]
    : kind === "train"
      ? [{ time: "08:00", price: 10000, title: "Départ de journée", detail: "Train · Classe à confirmer" }, { time: "18:30", price: 11500, title: "Départ du soir", detail: "Train · Place assise" }]
      : [{ time: "Maintenant", price: 3500, title: "Course urbaine", detail: "Taxi · Tarif indicatif" }, { time: "Sur réservation", price: 6000, title: "Transfert privé", detail: "Véhicule avec chauffeur" }];

  const routeTitle = `${origin.trim() || "Départ"} → ${destination.trim() || "Arrivée"}`;

  return (
    <WithNav>
      <ServiceBar title="Transports" />
      <div className="px-4">
        <div className="grid grid-cols-3 gap-3">
          {kinds.map((item) => (
            <button key={item.id} type="button" onClick={() => { setKind(item.id); setSearched(false); }} className={`flex flex-col items-center gap-1.5 rounded-xl py-2 text-sm font-bold ${kind === item.id ? "bg-primary/5 text-primary ring-1 ring-primary/30" : "text-foreground"}`}>
              <IconTile icon={item.icon} tone={item.tone} className={kind === item.id ? "ring-2 ring-primary ring-offset-2" : ""} />
              {item.label}
            </button>
          ))}
        </div>

        <section className="mt-5 rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <h2 className="font-extrabold">Où souhaitez-vous aller ?</h2>
          <div className="mt-3 space-y-3">
            <label className="flex items-center gap-3 rounded-xl bg-muted px-3 py-3"><MapPin className="size-5 text-primary" /><span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">Départ</span><input value={origin} onChange={(event) => { setOrigin(event.target.value); setSearched(false); }} className="w-full bg-transparent text-sm font-bold outline-hidden" /></span></label>
            <label className="flex items-center gap-3 rounded-xl bg-muted px-3 py-3"><MapPin className="size-5 text-primary" /><span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">Arrivée</span><input value={destination} onChange={(event) => { setDestination(event.target.value); setSearched(false); }} className="w-full bg-transparent text-sm font-bold outline-hidden" /></span></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="rounded-xl bg-muted px-3 py-2"><span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" /> Date</span><input type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setDate(event.target.value)} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden" /></label>
              <label className="rounded-xl bg-muted px-3 py-2"><span className="flex items-center gap-1 text-xs text-muted-foreground"><Users className="size-3.5" /> Voyageurs</span><select value={passengers} onChange={(event) => setPassengers(event.target.value)} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden">{Array.from({length:8},(_,i)=>String(i+1)).map((n)=><option key={n} value={n}>{n}</option>)}</select></label>
            </div>
          </div>
          <button type="button" className={`${cta} mt-4`} disabled={!origin.trim() || !destination.trim()} onClick={() => setSearched(true)}>Rechercher un trajet</button>
        </section>

        {searched ? (
          <section className="mt-6">
            <div className="flex items-center justify-between"><h2 className="font-extrabold">Trajets proposés</h2><span className="text-xs text-muted-foreground">{resultRows.length} résultats</span></div>
            <p className="mt-1 text-xs text-muted-foreground">{routeTitle} · {date} · {passengers} voyageur(s)</p>
            <div className="mt-3 space-y-3">
              {resultRows.map((row) => (
                <article key={row.title} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                  <div className="flex items-center justify-between gap-3">
                    <div><div className="font-extrabold">{row.title}</div><div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="size-3.5" /> {row.time} · {row.detail}</div></div>
                    <div className="text-right text-sm font-extrabold text-primary">{formatFcfa(row.price * Number(passengers))}</div>
                  </div>
                  <Link to="/reservation-trajet" search={{ kind, title: routeTitle, detail: `${row.detail} · ${row.time} · ${passengers} voyageur(s)`, price: String(row.price * Number(passengers)), date }} className={`${cta} mt-3 h-11 text-sm`}>Choisir ce trajet</Link>
                </article>
              ))}
            </div>
            <p className="mt-3 rounded-xl bg-muted p-3 text-xs text-muted-foreground">Résultats de démonstration : les horaires, tarifs et places disponibles devront être fournis par les transporteurs partenaires.</p>
          </section>
        ) : (
          <div className="mt-5 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
            <img src={img.bus} alt="Autocar sur la route" loading="lazy" width={1100} height={619} className="aspect-[16/7] w-full object-cover" />
            <div className="p-3"><div className="font-bold">Voyagez entre les villes du Congo</div><p className="mt-1 text-sm text-muted-foreground">Comparez les options puis préparez votre réservation.</p></div>
          </div>
        )}
      </div>
    </WithNav>
  );
}
