import { createFileRoute, Link } from "@tanstack/react-router";
import { BedDouble, CalendarDays, ChevronRight, Palmtree, Plane, Search, Users } from "lucide-react";
import { useEffect, useState } from "react";

import { cta, IconTile, ServiceBar, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/voyages")({
  validateSearch: (search: Record<string, unknown>): { kind?: "flight" | "hotel" | "stay" } => {
    const selected = kinds.find((item) => item.id === search["kind"]);
    return selected ? { kind: selected.id } : {};
  },
  head: () => seo("Voyages", "Préparez vos recherches de vols, hôtels et séjours au départ de Brazzaville."),
  component: TravelPage,
});

const kinds = [
  { id: "flight", label: "Vols", icon: Plane, tone: "sky" },
  { id: "hotel", label: "Hôtels", icon: BedDouble, tone: "orange" },
  { id: "stay", label: "Séjours", icon: Palmtree, tone: "primary" },
] as const;

function TravelPage() {
  const { kind: initialKind } = Route.useSearch();
  const [kind, setKind] = useState<(typeof kinds)[number]["id"]>(initialKind ?? "flight");
  useEffect(() => {
    if (initialKind) {
      setKind(initialKind);
      setSearched(false);
    }
  }, [initialKind]);
  const [origin, setOrigin] = useState("Brazzaville (BZV)");
  const [destination, setDestination] = useState("Paris (CDG)");
  const [departure, setDeparture] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [returnDate, setReturnDate] = useState(() => new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const [travelers, setTravelers] = useState("1");
  const [searched, setSearched] = useState(false);

  const flightResults = [
    { title: "Option économique", detail: "Classe économique · horaires à confirmer", price: 325000 },
    { title: "Option flexible", detail: "Modification selon conditions du billet", price: 398000 },
  ];
  const hotelResults = [
    { title: "Hébergement confort", detail: "Chambre standard · petit-déjeuner à confirmer", price: 45000 },
    { title: "Hébergement premium", detail: "Chambre supérieure · services à confirmer", price: 72000 },
  ];
  const stayResults = [
    { title: "Séjour découverte", detail: "3 nuits · programme à confirmer", price: 135000 },
    { title: "Séjour confort", detail: "5 nuits · programme à confirmer", price: 245000 },
  ];
  const results = kind === "flight" ? flightResults : kind === "hotel" ? hotelResults : stayResults;
  const title = kind === "flight" ? `${origin} → ${destination}` : `${kind === "hotel" ? "Hôtel à" : "Séjour à"} ${destination}`;

  return (
    <WithNav>
      <ServiceBar title="Voyages" />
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
          <h2 className="font-extrabold">{kind === "flight" ? "Où souhaitez-vous voyager ?" : kind === "hotel" ? "Où souhaitez-vous séjourner ?" : "Quel séjour recherchez-vous ?"}</h2>
          {kind === "flight" ? (
            <div className="mt-3 space-y-2">
              <label className="block rounded-xl bg-muted px-3 py-2"><span className="block text-xs text-muted-foreground">De</span><input value={origin} onChange={(event) => {setOrigin(event.target.value);setSearched(false);}} className="w-full bg-transparent text-sm font-bold outline-hidden" /></label>
              <label className="block rounded-xl bg-muted px-3 py-2"><span className="block text-xs text-muted-foreground">Vers</span><input value={destination} onChange={(event) => {setDestination(event.target.value);setSearched(false);}} className="w-full bg-transparent text-sm font-bold outline-hidden" /></label>
            </div>
          ) : (
            <label className="mt-3 block rounded-xl bg-muted px-3 py-2"><span className="block text-xs text-muted-foreground">Ville ou destination</span><input value={destination} onChange={(event) => {setDestination(event.target.value);setSearched(false);}} className="w-full bg-transparent text-sm font-bold outline-hidden" /></label>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="rounded-xl bg-muted px-3 py-2"><span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{kind === "flight" ? "Départ" : "Arrivée"}</span><input type="date" value={departure} min={new Date().toISOString().slice(0, 10)} onChange={(event) => {setDeparture(event.target.value);setSearched(false);}} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden" /></label>
            <label className="rounded-xl bg-muted px-3 py-2"><span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{kind === "flight" ? "Retour" : "Départ"}</span><input type="date" value={returnDate} min={departure} onChange={(event) => {setReturnDate(event.target.value);setSearched(false);}} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden" /></label>
          </div>
          <label className="mt-3 flex items-center gap-2 rounded-xl bg-muted px-3 py-3"><Users className="size-4 text-primary" /><span className="text-sm font-semibold">Voyageurs</span><select value={travelers} onChange={(event) => setTravelers(event.target.value)} className="ml-auto bg-transparent text-sm font-bold outline-hidden">{Array.from({length:8},(_,i)=>String(i+1)).map((n)=><option key={n} value={n}>{n}</option>)}</select></label>
          <button type="button" className={`${cta} mt-4`} disabled={!destination.trim() || (kind === "flight" && !origin.trim())} onClick={() => setSearched(true)}><Search className="size-5" /> Rechercher</button>
        </section>

        {searched ? (
          <section className="mt-6">
            <h2 className="font-extrabold">Options de voyage</h2>
            <p className="mt-1 text-xs text-muted-foreground">{title} · {departure} – {returnDate}</p>
            <div className="mt-3 space-y-3">
              {results.map((item) => (
                <article key={item.title} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                  <div className="font-extrabold">{item.title}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{item.detail} · {travelers} voyageur(s)</p>
                  <div className="mt-2 text-lg font-extrabold text-primary">{formatFcfa(item.price * Number(travelers))}{kind === "hotel" ? " / nuit" : ""}</div>
                  <Link to="/reservation-trajet" search={{ kind, title, detail: `${item.detail} · ${travelers} voyageur(s)`, price: String(item.price * Number(travelers)), date: departure }} className={`${cta} mt-3 h-11 text-sm`}>Choisir cette option</Link>
                </article>
              ))}
            </div>
            <p className="mt-3 rounded-xl bg-muted p-3 text-xs text-muted-foreground">Options de démonstration : les prix, itinéraires, horaires et disponibilités réels devront provenir des compagnies et hébergeurs partenaires.</p>
          </section>
        ) : (
          <img src={img.plane} alt="Avion au-dessus des nuages" loading="lazy" width={1100} height={619} className="mt-5 aspect-video w-full rounded-2xl object-cover shadow-card" />
        )}
      </div>
    </WithNav>
  );
}
