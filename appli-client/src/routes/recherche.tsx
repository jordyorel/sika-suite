import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { EmptyState, ServiceBar, WithNav } from "@/components/sika";
import { deals, dishes, events, restaurant, restaurants } from "@/lib/data";
import { img } from "@/lib/images";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/recherche")({
  validateSearch: (search: Record<string, unknown>): { q?: string } =>
    typeof search.q === "string" ? { q: search.q } : {},
  head: () => seo("Recherche", "Recherchez un événement, un plat ou un service SIKA."),
  component: SearchPage,
});

function SearchPage() {
  const { q = "" } = Route.useSearch();
  const [term, setTerm] = useState(q);
  const query = term.trim().toLocaleLowerCase("fr");
  const results = useMemo(() => {
    if (!query) return [];
    const found = [
      ...events.filter((item) => [item.title, item.place, ...item.tags].join(" ").toLocaleLowerCase("fr").includes(query)).map((item) => ({
        key: `event:${item.id}`, title: item.title, subtitle: `${item.place} · ${item.date}`, image: item.image, to: "/evenement/$id" as const, params: { id: item.id }, kind: "Événement",
      })),
      ...dishes.filter((item) => [item.name, item.desc].join(" ").toLocaleLowerCase("fr").includes(query)).map((item) => ({
        key: `dish:${item.id}`, title: item.name, subtitle: `${formatFcfa(item.price)} · ${restaurant.name}`, image: item.image, to: "/plat/$id" as const, params: { id: item.id }, kind: "Plat",
      })),
      ...restaurants.filter((item) => [item.name, item.cuisine, item.city].join(" ").toLocaleLowerCase("fr").includes(query)).map((item) => ({
        key: `restaurant:${item.id}`, title: item.name, subtitle: `${item.cuisine} · ${item.distance}`, image: item.image, to: "/restaurant/$id" as const, params: { id: item.id }, kind: "Restaurant",
      })),
      ...([
        { key: "service:billets", title: "Billets & événements", subtitle: "Concerts, spectacles et événements", image: img.concert, to: "/billets" as const, kind: "Service" },
        { key: "service:lounge", title: "Lounge", subtitle: "Lounges et bars", image: img.lounge, to: "/lounge" as const, kind: "Service" },
        { key: "service:club", title: "Boîte de nuit", subtitle: "Clubs et soirées", image: img.club, to: "/boite-de-nuit" as const, kind: "Service" },
        { key: "service:transport", title: "Transports", subtitle: "Bus, train et taxi", image: img.bus, to: "/transports" as const, kind: "Service" },
        { key: "service:travel", title: "Voyages", subtitle: "Vols, hôtels et séjours", image: img.plane, to: "/voyages" as const, kind: "Service" },
      ].filter((item) => [item.title, item.subtitle].join(" ").toLocaleLowerCase("fr").includes(query))),
    ];
    return found;
  }, [query]);

  return (
    <WithNav>
      <ServiceBar title="Recherche" />
      <form className="px-4 pt-2" onSubmit={(event) => { event.preventDefault(); }}>
        <label className="flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input autoFocus value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Un restaurant, un plat, un événement…" className="min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
          {term ? <button type="button" onClick={() => setTerm("")} className="text-xs font-bold text-primary">Effacer</button> : null}
        </label>
      </form>

      {!query ? (
        <div className="px-4 pt-6">
          <h2 className="font-extrabold">Suggestions</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {["Poulet braisé", "Concert", "Restaurant", "Voyages", "Bus"].map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => setTerm(suggestion)} className="rounded-full bg-secondary px-3 py-2 text-sm font-semibold">{suggestion}</button>
            ))}
          </div>
          <h2 className="mt-7 font-extrabold">Offres populaires</h2>
          <div className="mt-3 grid grid-cols-3 gap-3">
            {deals.map((dish) => (
              <Link key={dish.id} to="/plat/$id" params={{ id: dish.id }} className="overflow-hidden rounded-xl border border-border/60 bg-card">
                <img src={dish.image} alt="" width={300} height={220} className="aspect-[5/4] w-full object-cover" />
                <span className="block p-2 text-xs font-bold">{dish.name}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : results.length ? (
        <div className="px-4 pt-5">
          <div className="mb-3 text-sm text-muted-foreground">{results.length} résultat(s) pour « {term} »</div>
          <ul className="space-y-3">
            {results.map((item) => {
              const content = (
                <span className="grid grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/60 bg-card p-2 shadow-card">
                  <img src={item.image} alt="" width={152} height={120} className="size-[76px] rounded-xl object-cover" />
                  <span className="min-w-0"><span className="block text-[10px] font-bold uppercase tracking-wide text-primary">{item.kind}</span><span className="block truncate font-bold">{item.title}</span><span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span></span>
                  <ArrowRight className="size-4 text-muted-foreground" />
                </span>
              );
              return (
                <li key={item.key}>
                  {item.kind === "Service" ? (
                    <Link to={item.to}>{content}</Link>
                  ) : (
                    <Link to={item.to} params={item.params}>{content}</Link>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <EmptyState title="Aucun résultat" text={`Nous n’avons rien trouvé pour « ${term} ». Essayez un autre mot-clé.`} />
      )}
    </WithNav>
  );
}
