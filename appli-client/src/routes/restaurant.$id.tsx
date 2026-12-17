import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { CheckCircle2, Clock, Heart, MapPin, Plus, Share2, ShoppingCart, Utensils } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { EmptyState, FloatingBack, Rating } from "@/components/sika";
import { dishes, getRestaurant, restaurant } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const tabs = ["menu", "avis", "infos"] as const;
type Tab = (typeof tabs)[number];

export const Route = createFileRoute("/restaurant/$id")({
  validateSearch: (s: Record<string, unknown>): { tab?: Tab; source?: "qr" } => {
    const tab = tabs.find((t) => t === s["tab"]);
    return { ...(tab ? { tab } : {}), ...(s["source"] === "qr" ? { source: "qr" as const } : {}) };
  },
  loader: ({ params }) => {
    const selected = getRestaurant(params.id);
    if (!selected) throw notFound();
    return { title: selected.name, description: `Menu, avis et commande en ligne chez ${selected.name}, Brazzaville.` };
  },
  head: ({ loaderData }) => seo(loaderData?.title ?? "Restaurant", loaderData?.description ?? "Menu et commande en ligne sur SIKA."),
  notFoundComponent: () => (
    <EmptyState title="Restaurant introuvable" text="Cet établissement n'existe pas ou plus." />
  ),
  errorComponent: () => (
    <EmptyState title="Page indisponible" text="Impossible d'afficher ce restaurant." />
  ),
  component: RestaurantPage,
});

const categories = [
  { id: "jour", label: "Plats du jour" },
  { id: "grillades", label: "Grillades" },
  { id: "accompagnements", label: "Accompagnements" },
] as const;

const reviews = [
  { name: "Grâce M.", note: 5, text: "Le poulet braisé est excellent, service rapide." },
  { name: "Patrick N.", note: 4, text: "Très bon cadre, portions généreuses." },
];

function RestaurantPage() {
  const { id } = Route.useParams();
  const { tab = "menu", source } = Route.useSearch();
  const r = getRestaurant(id) ?? restaurant;
  const [category, setCategory] = useState<(typeof categories)[number]["id"]>("jour");
  const { add, count, sub, toggleFavorite, favorites, reviews: customerReviews, orderSource, mode, set } = useStore();
  useEffect(() => {
    const nextSource = source === "qr" ? "qr" : "app";
    const nextMode = nextSource === "qr" ? "surplace" : mode === "surplace" ? "livraison" : mode;
    if (orderSource !== nextSource || mode !== nextMode) set({ orderSource: nextSource, mode: nextMode });
  }, [source, orderSource, mode, set]);
  const isFavorite = favorites.includes(`restaurant:${r.id}`);

  return (
    <div className="pb-28">
      <div className="relative h-52">
        <img
          src={r.image}
          alt={`Salle du restaurant ${r.name}`}
          width={1100}
          height={619}
          fetchPriority="high"
          className="size-full object-cover"
        />
        <div className="absolute inset-x-0 top-0 flex justify-between p-4">
          <FloatingBack />
          <div className="flex gap-2">
            {[
              { icon: Share2, label: "Partager" },
              { icon: Heart, label: "Ajouter aux favoris" },
            ].map((b) => (
              <button
                key={b.label}
                type="button"
                aria-label={b.label}
                onClick={async () => {
                  if (b.label === "Partager") {
                    try {
                      await navigator.clipboard.writeText(window.location.href);
                      toast.success("Lien copié.");
                    } catch {
                      toast.error("Impossible de copier le lien sur cet appareil.");
                    }
                  } else {
                    toggleFavorite(`restaurant:${r.id}`);
                    toast(isFavorite ? "Retiré des favoris" : "Ajouté aux favoris");
                  }
                }}
                className="flex size-10 items-center justify-center rounded-full bg-foreground/45 text-background backdrop-blur-sm"
              >
                <b.icon className={cn("size-5", b.label === "Ajouter aux favoris" && isFavorite && "fill-current")} />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="relative -mt-6 rounded-t-3xl bg-background px-4 pt-4">
        <div className="flex gap-3">
          <span className="-mt-12 flex size-20 shrink-0 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground shadow-card">
            <Utensils className="size-9" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-extrabold">{r.name}</h1>
            <p className="flex items-center gap-1.5 text-sm">
              <Rating value={r.rating} />
              <span className="text-muted-foreground">({r.reviews})</span>
            </p>
          </div>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {r.kind} · {r.cuisine}
        </p>

        <div className="mt-3 flex items-center justify-between rounded-xl border border-border/60 bg-card px-4 py-2.5 text-sm font-semibold shadow-card">
          <span className="flex items-center gap-1.5">
            <MapPin className="size-4" /> {r.distance}
          </span>
          <span className="flex items-center gap-1.5">
            <Clock className="size-4" /> {r.delay}
          </span>
          <span className="flex items-center gap-1.5 text-success">
            <CheckCircle2 className="size-4" /> Ouvert
          </span>
        </div>

        <div role="tablist" className="mt-4 grid grid-cols-3 border-b border-border">
          {tabs.map((t) => (
            <Link
              key={t}
              role="tab"
              aria-selected={tab === t}
              to="/restaurant/$id"
              params={{ id: r.id }}
              search={{ tab: t, ...(source === "qr" ? { source: "qr" as const } : {}) }}
              replace
              className={cn(
                "border-b-2 py-2.5 text-center font-bold capitalize",
                tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground",
              )}
            >
              {t}
            </Link>
          ))}
        </div>

        {tab === "menu" ? (
          <>
            <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={cn(
                    "shrink-0 rounded-full px-4 py-2 text-sm font-bold",
                    category === c.id
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-card",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <ul className="mt-2 divide-y divide-border">
              {dishes
                .filter((d) => d.category === category)
                .map((d) => (
                  <li key={d.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3">
                    <Link to="/plat/$id" params={{ id: d.id }} search={{ restaurantId: r.id, ...(source === "qr" ? { source: "qr" as const } : {}) }}>
                      <img
                        src={d.image}
                        alt={d.name}
                        loading="lazy"
                        width={160}
                        height={128}
                        className="h-16 w-20 rounded-xl object-cover"
                      />
                    </Link>
                    <Link to="/plat/$id" params={{ id: d.id }} search={{ restaurantId: r.id, ...(source === "qr" ? { source: "qr" as const } : {}) }} className="min-w-0">
                      <div className="truncate font-bold">{d.name}</div>
                      <div className="truncate text-xs text-muted-foreground">{d.desc}</div>
                      <Rating value={d.rating} />
                    </Link>
                    <div className="flex items-center gap-2">
                      <div className="text-right">
                        <div className="text-sm font-extrabold text-primary">{formatFcfa(d.price)}</div>
                        {d.oldPrice ? (
                          <div className="text-xs text-muted-foreground line-through">
                            {formatFcfa(d.oldPrice)}
                          </div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        aria-label={`Ajouter ${d.name} au panier`}
                        onClick={() => add(d.id)}
                        className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      >
                        <Plus className="size-4" />
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          </>
        ) : null}

        {tab === "avis" ? (
          <div className="mt-4 space-y-3">
            <Link to="/avis" search={{ target: `Restaurant ${r.name}` }} className="flex w-full items-center justify-center rounded-full bg-primary px-4 py-3 text-sm font-bold text-primary-foreground">Donner mon avis</Link>
            {reviews.map((v) => (
              <div key={v.name} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                <div className="flex items-center justify-between"><span className="font-bold">{v.name}</span><Rating value={v.note} /></div>
                <p className="mt-1 text-sm text-muted-foreground">{v.text}</p>
              </div>
            ))}
            {customerReviews.filter((review) => review.target === `Restaurant ${r.name}`).map((review) => (
              <div key={review.id} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                <div className="flex items-center justify-between"><span className="font-bold">Avis client</span><Rating value={review.rating} /></div>
                {review.comment ? <p className="mt-1 text-sm text-muted-foreground">{review.comment}</p> : null}
              </div>
            ))}
          </div>
        ) : null}

        {tab === "infos" ? (
          <dl className="mt-4 space-y-3 text-sm">
            {[
              ["Adresse", "Avenue de la Paix, Brazzaville"],
              ["Horaires", "Tous les jours, 11h – 23h"],
              ["Services", "Livraison · À emporter · Sur place"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                <dt className="font-bold">{k}</dt>
                <dd className="text-muted-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      {count > 0 ? (
        <div className="fixed bottom-4 left-1/2 z-30 w-full max-w-[430px] -translate-x-1/2 px-4">
          <div className="flex items-center justify-between rounded-2xl bg-primary py-2.5 pr-3 pl-5 text-primary-foreground shadow-cta">
            <div className="flex items-center gap-3">
              <ShoppingCart className="size-6" />
              <div className="text-sm leading-tight">
                <div>
                  {count} article{count > 1 ? "s" : ""}
                </div>
                <div className="font-bold">{formatFcfa(sub)}</div>
              </div>
            </div>
            <Link
              to="/panier"
              className="rounded-full bg-card px-5 py-2.5 text-sm font-bold text-primary"
            >
              Voir le panier
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
