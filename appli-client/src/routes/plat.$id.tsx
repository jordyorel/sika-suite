import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { Bike, ChevronRight, Heart, Share2, ShoppingBag, ShoppingCart, Store, Utensils } from "lucide-react";
import { toast } from "sonner";
import { useEffect } from "react";

import { BottomAction, cta, EmptyState, FloatingBack, Rating } from "@/components/sika";
import { getDish, getRestaurant, restaurant } from "@/lib/data";
import { formatFcfa, type OrderMode } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/plat/$id")({
  validateSearch: (search: Record<string, unknown>): { restaurantId?: string; source?: "qr" } => ({
    ...(typeof search.restaurantId === "string" ? { restaurantId: search.restaurantId } : {}),
    ...(search.source === "qr" ? { source: "qr" as const } : {}),
  }),
  loader: ({ params }) => {
    const dish = getDish(params.id);
    if (!dish) throw notFound();
    return { name: dish.name, desc: dish.desc };
  },
  head: ({ loaderData }) =>
    seo(loaderData?.name ?? "Plat", `${loaderData?.desc ?? "Plat"} — à commander au restaurant Le Palais.`),
  notFoundComponent: () => <EmptyState title="Plat introuvable" text="Ce plat n'est plus à la carte." />,
  errorComponent: () => <EmptyState title="Page indisponible" text="Impossible d'afficher ce plat." />,
  component: DishPage,
});

function DishPage() {
  const { id } = Route.useParams();
  const { restaurantId, source } = Route.useSearch();
  const dish = getDish(id);
  const currentRestaurant = restaurantId ? getRestaurant(restaurantId) ?? restaurant : restaurant;
  const { add, mode, set, toggleFavorite, favorites, orderSource } = useStore();
  const isQrFlow = source === "qr";
  useEffect(() => {
    const nextSource = source === "qr" ? "qr" : "app";
    const nextMode = nextSource === "qr" ? "surplace" : mode === "surplace" ? "livraison" : mode;
    if (orderSource !== nextSource || mode !== nextMode) set({ orderSource: nextSource, mode: nextMode });
  }, [source, orderSource, mode, set]);
  const isFavorite = dish ? favorites.includes(`dish:${dish.id}`) : false;
  const modes: { id: OrderMode; label: string; icon: typeof Bike }[] = isQrFlow
    ? [
        { id: "retrait", label: "À emporter", icon: ShoppingBag },
        { id: "surplace", label: "Sur place", icon: Store },
      ]
    : [
        { id: "livraison", label: "Livraison", icon: Bike },
        { id: "retrait", label: "Retrait sur place", icon: ShoppingBag },
      ];
  const navigate = useNavigate();
  if (!dish) return null;

  return (
    <div className="pb-28">
      <div className="relative aspect-[4/3]">
        <img
          src={dish.image}
          alt={dish.name}
          width={1024}
          height={768}
          fetchPriority="high"
          className="size-full object-cover"
        />
        <div className="absolute inset-x-0 top-0 flex justify-between p-4">
          <FloatingBack />
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Partager"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  toast.success("Lien copié.");
                } catch {
                  toast.error("Impossible de copier le lien sur cet appareil.");
                }
              }}
              className="flex size-10 items-center justify-center rounded-full bg-foreground/45 text-background"
            >
              <Share2 className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Ajouter aux favoris"
              onClick={() => { toggleFavorite(`dish:${dish.id}`); toast(isFavorite ? "Retiré des favoris" : "Ajouté aux favoris"); }}
              className="flex size-10 items-center justify-center rounded-full bg-foreground/45 text-background"
            >
              <Heart className={cn("size-5", isFavorite && "fill-current")} />
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 pt-4">
        <h1 className="text-2xl font-extrabold">{dish.name}</h1>
        <div className="mt-2 flex items-center gap-3">
          <span className="text-2xl font-extrabold text-primary">{formatFcfa(dish.price)}</span>
          {dish.oldPrice ? (
            <span className="text-muted-foreground line-through">{formatFcfa(dish.oldPrice)}</span>
          ) : null}
          {dish.discount ? (
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-sm font-bold text-primary-foreground">
              -{dish.discount}%
            </span>
          ) : null}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {dish.name}, {dish.desc.toLowerCase()}.
          <br />
          Une recette savoureuse et locale.
        </p>

        <Link
          to="/restaurant/$id"
          params={{ id: currentRestaurant.id }}
          search={{ ...(source === "qr" ? { source: "qr" as const } : {}) }}
          className="mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-accent text-primary">
            <Utensils className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-bold">Restaurant {currentRestaurant.name}</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              {currentRestaurant.distance} · <Rating value={currentRestaurant.rating} className="text-xs" /> (
              {currentRestaurant.reviews})
            </span>
          </span>
          <ChevronRight className="size-5" />
        </Link>

        <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Mode de commande">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => set({ mode: m.id })}
              className={cn(
                "flex flex-col items-center gap-1 rounded-2xl border bg-card py-3 text-xs font-bold shadow-card",
                mode === m.id ? "border-primary text-primary" : "border-border/60",
              )}
            >
              <m.icon className="size-5" />
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <BottomAction>
        <button
          type="button"
          className={cta}
          onClick={() => {
            add(dish.id);
            void navigate({ to: "/panier" });
          }}
        >
          <ShoppingCart className="size-5" /> Ajouter au panier
        </button>
      </BottomAction>
    </div>
  );
}
