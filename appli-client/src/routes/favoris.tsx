import { createFileRoute, Link } from "@tanstack/react-router";
import { Heart } from "lucide-react";

import { EmptyState, TopBar, WithNav } from "@/components/sika";
import { getDish, getEvent, restaurant } from "@/lib/data";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/favoris")({
  head: () => ({ meta: [{ title: "Mes favoris | SIKA" }] }),
  component: FavoritesPage,
});

function FavoritesPage() {
  const { favorites } = useStore();
  const entries = favorites.map((key) => {
    const [kind, id] = key.split(":");
    if (kind === "event") {
      const event = getEvent(id ?? "");
      return event ? { key, title: event.title, detail: event.date, image: event.image, to: "/evenement/$id" as const, params: { id: event.id } } : null;
    }
    if (kind === "dish") {
      const dish = getDish(id ?? "");
      return dish ? { key, title: dish.name, detail: dish.desc, image: dish.image, to: "/plat/$id" as const, params: { id: dish.id } } : null;
    }
    if (kind === "restaurant" && id === restaurant.id) {
      return { key, title: restaurant.name, detail: restaurant.cuisine, image: restaurant.image, to: "/restaurant/$id" as const, params: { id: restaurant.id } };
    }
    return null;
  }).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  return (
    <WithNav>
      <TopBar title="Mes favoris" />
      {entries.length === 0 ? (
        <EmptyState title="Aucun favori pour le moment" text="Ajoutez un restaurant, un plat ou un événement avec le cœur pour le retrouver ici." />
      ) : (
        <ul className="space-y-3 px-4 pt-3">
          {entries.map((entry) => (
            <li key={entry.key}>
              <Link to={entry.to} params={entry.params as never} className="grid grid-cols-[80px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
                <img src={entry.image} alt="" width={160} height={128} className="h-16 w-20 rounded-xl object-cover" />
                <span className="min-w-0"><span className="block truncate font-bold">{entry.title}</span><span className="block truncate text-xs text-muted-foreground">{entry.detail}</span></span>
                <Heart className="size-5 fill-primary text-primary" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </WithNav>
  );
}
