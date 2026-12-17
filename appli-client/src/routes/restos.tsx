import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDownWideNarrow, Bike, MapPin, Search, SlidersHorizontal, Star } from "lucide-react";
import { useMemo, useState } from "react";

import { Rating, ServiceBar, WithNav } from "@/components/sika";
import { restaurants } from "@/lib/data";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

const filters = ["Tout", "Cuisine locale", "Grillades", "Poissons"] as const;
type Filter = (typeof filters)[number];

export const Route = createFileRoute("/restos")({
  head: () => seo("Restaurants", "Découvrez les restaurants partenaires SIKA à Brazzaville."),
  component: RestaurantsPage,
});

function RestaurantsPage() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("Tout");
  const [sort, setSort] = useState<"recommended" | "rating" | "distance">("recommended");

  const items = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("fr");
    const found = restaurants.filter((item) => {
      const matchesText = !normalized || [item.name, item.cuisine, item.city].join(" ").toLocaleLowerCase("fr").includes(normalized);
      const cuisine = item.cuisine.toLocaleLowerCase("fr");
      const matchesFilter = filter === "Tout"
        || (filter === "Cuisine locale" && (cuisine.includes("locale") || cuisine.includes("congo") || cuisine.includes("africaine")))
        || (filter === "Grillades" && cuisine.includes("grill"))
        || (filter === "Poissons" && cuisine.includes("poisson"));
      return matchesText && matchesFilter;
    });
    if (sort === "rating") return [...found].sort((a, b) => Number(b.rating.replace(",", ".")) - Number(a.rating.replace(",", ".")));
    if (sort === "distance") return [...found].sort((a, b) => parseFloat(a.distance) - parseFloat(b.distance));
    return found;
  }, [filter, query, sort]);

  return (
    <WithNav>
      <ServiceBar title="Restaurants" />
      <div className="px-4 pt-2">
        <label className="flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 text-muted-foreground" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Restaurant, cuisine, quartier…" className="min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
        </label>
        <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto">
          {filters.map((item) => (
            <button key={item} type="button" onClick={() => setFilter(item)} className={cn("shrink-0 rounded-full px-4 py-2 text-xs font-bold", filter === item ? "bg-primary text-primary-foreground" : "border border-border bg-card")}>{item}</button>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-sm font-extrabold">{items.length} établissement(s)</span>
          <label className="flex items-center gap-1 text-xs font-semibold text-muted-foreground"><ArrowDownWideNarrow className="size-4" /><select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="bg-transparent outline-hidden"><option value="recommended">Recommandés</option><option value="rating">Mieux notés</option><option value="distance">Plus proches</option></select></label>
        </div>

        {items.length ? (
          <ul className="mt-3 space-y-4">
            {items.map((item) => (
              <li key={item.id}>
                <Link to="/restaurant/$id" params={{ id: item.id }} className="block overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
                  <div className="relative">
                    <img src={item.image} alt={item.name} width={1100} height={619} loading="lazy" className="aspect-[16/8] w-full object-cover" />
                    {item.demo ? <span className="absolute top-3 left-3 rounded-full bg-foreground/80 px-2.5 py-1 text-[10px] font-bold text-background">Partenaire démo</span> : null}
                    <span className="absolute right-3 bottom-3 rounded-full bg-card px-3 py-1 text-xs font-bold text-primary"><Bike className="mr-1 inline size-3.5" />{item.delay}</span>
                  </div>
                  <div className="p-3">
                    <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="truncate font-extrabold">{item.name}</h2><p className="mt-0.5 truncate text-xs text-muted-foreground">{item.cuisine}</p></div><Rating value={item.rating} /></div>
                    <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="size-3.5" />{item.distance} · {item.city}<span className="ml-auto font-bold text-primary">Voir le menu →</span></div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="py-16 text-center"><SlidersHorizontal className="mx-auto size-9 text-muted-foreground" /><h2 className="mt-3 font-extrabold">Aucun restaurant trouvé</h2><p className="mt-1 text-sm text-muted-foreground">Modifiez votre recherche ou choisissez une autre catégorie.</p><button type="button" onClick={() => { setQuery(""); setFilter("Tout"); }} className="mt-4 text-sm font-bold text-primary">Effacer les filtres</button></div>
        )}
        <p className="mt-5 text-xs text-muted-foreground">Les établissements marqués « Partenaire démo » illustrent le catalogue. Leurs coordonnées, menus et disponibilités doivent être validés avec les partenaires avant lancement.</p>
      </div>
    </WithNav>
  );
}
