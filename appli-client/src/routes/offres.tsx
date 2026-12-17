import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Flame, Percent, Search, Utensils } from "lucide-react";
import { useMemo, useState } from "react";

import { TopBar, WithNav } from "@/components/sika";
import { deals, dishes } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/offres")({
  head: () => seo("Bonnes affaires", "Retrouvez toutes les offres et promotions disponibles sur SIKA."),
  component: OffersPage,
});

function OffersPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | "discount" | "all-dishes">("all");
  const items = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("fr");
    return dishes.filter((dish) => {
      const matchesQuery = !q || [dish.name, dish.desc].join(" ").toLocaleLowerCase("fr").includes(q);
      const matchesCategory = category === "all" || (category === "discount" ? Boolean(dish.discount) : true);
      return matchesQuery && matchesCategory;
    }).sort((a,b) => (b.discount ?? 0) - (a.discount ?? 0));
  }, [category, query]);

  return (
    <WithNav>
      <TopBar title="Bonnes affaires" />
      <div className="px-4 pt-2">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="flex items-center gap-2 font-extrabold text-violet"><Flame className="size-5" /> Les offres du moment</div>
          <p className="mt-1 text-sm text-muted-foreground">Découvrez les plats et promotions proposés par les établissements sur SIKA.</p>
        </div>
        <label className="mt-4 flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 text-muted-foreground" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher une offre ou un plat…" className="min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
        </label>
        <div className="mt-4 flex gap-2">
          {([{id:"all",label:"Tout"},{id:"discount",label:"En promotion"},{id:"all-dishes",label:"Tous les plats"}] as const).map((item) => (
            <button key={item.id} type="button" onClick={() => setCategory(item.id)} className={`rounded-full px-3 py-2 text-xs font-bold ${category === item.id ? "bg-primary text-primary-foreground" : "border border-border bg-card"}`}>{item.label}</button>
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between"><h2 className="font-extrabold">{category === "discount" ? "Offres à prix réduit" : "À découvrir"}</h2><span className="text-xs text-muted-foreground">{items.length} plat(s)</span></div>
        {items.length ? (
          <ul className="mt-3 grid grid-cols-2 gap-3">
            {items.map((dish) => (
              <li key={dish.id}>
                <Link to="/plat/$id" params={{id:dish.id}} className="block overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
                  <div className="relative"><img src={dish.image} alt={dish.name} width={500} height={400} loading="lazy" className="aspect-[5/4] w-full object-cover" />
                    {dish.discount ? <span className="absolute top-2 right-2 rounded-full bg-primary px-2.5 py-1 text-xs font-extrabold text-primary-foreground">-{dish.discount}%</span> : null}
                  </div>
                  <div className="p-3"><div className="truncate font-extrabold">{dish.name}</div><div className="mt-1 text-xs text-muted-foreground">{dish.desc}</div><div className="mt-2 font-extrabold text-primary">{formatFcfa(dish.price)}</div>{dish.oldPrice ? <div className="text-xs text-muted-foreground line-through">{formatFcfa(dish.oldPrice)}</div> : null}</div>
                </Link>
              </li>
            ))}
          </ul>
        ) : <div className="py-14 text-center"><Percent className="mx-auto size-9 text-muted-foreground" /><h2 className="mt-3 font-bold">Aucune offre trouvée</h2><p className="mt-1 text-sm text-muted-foreground">Essayez un autre mot-clé.</p></div>}
        <p className="mt-5 text-xs text-muted-foreground">Catalogue de démonstration : les prix et promotions doivent être confirmés par les restaurants partenaires avant publication.</p>
      </div>
    </WithNav>
  );
}
