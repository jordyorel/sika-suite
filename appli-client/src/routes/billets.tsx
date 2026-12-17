import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";

import { ServiceBar, WithNav } from "@/components/sika";
import { events } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

const filters = [
  { id: "tout", label: "Tout" },
  { id: "concerts", label: "Concerts" },
  { id: "spectacles", label: "Spectacles" },
  { id: "sports", label: "Sports" },
] as const;
type Filter = (typeof filters)[number]["id"];

export const Route = createFileRoute("/billets")({
  validateSearch: (s: Record<string, unknown>): { type?: Filter } => {
    const f = filters.find((x) => x.id === s["type"]);
    return f && f.id !== "tout" ? { type: f.id } : {};
  },
  head: () =>
    seo("Billets & Événements", "Concerts, spectacles, sport et conférences à Brazzaville : réservez vos billets."),
  component: TicketsPage,
});

function TicketsPage() {
  const { type = "tout" } = Route.useSearch();
  const list = events.filter((e) => type === "tout" || e.category === type);
  const [featured, ...rest] = list;

  return (
    <WithNav>
      <ServiceBar title="Billets & Événements" />
      <div className="no-scrollbar flex gap-5 overflow-x-auto border-b border-border px-4">
        {filters.map((f) => (
          <Link
            key={f.id}
            to="/billets"
            search={f.id === "tout" ? {} : { type: f.id }}
            replace
            className={cn(
              "shrink-0 border-b-2 pb-2 text-sm font-bold",
              type === f.id ? "border-primary text-primary" : "border-transparent text-muted-foreground",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <div className="space-y-3 px-4 pt-4">
        {featured ? (
          <Link
            to="/evenement/$id"
            params={{ id: featured.id }}
            className="block overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
          >
            <div className="relative isolate h-44 bg-brand p-4 text-brand-foreground">
              <img
                src={featured.image}
                alt=""
                width={1100}
                height={619}
                fetchPriority="high"
                className="absolute inset-0 -z-20 size-full object-cover"
              />
              <div className="absolute inset-0 -z-10 bg-linear-to-r from-brand/90 to-transparent" />
              <h2 className="max-w-[60%] text-xl leading-tight font-extrabold">{featured.title}</h2>
              <p className="mt-2 flex items-center gap-2 text-sm font-medium">
                <CalendarDays className="size-4" /> {featured.date}
              </p>
            </div>
            <div className="flex items-center justify-between p-3">
              <span className="text-sm">
                À partir de{" "}
                <span className="font-extrabold text-primary">
                  {formatFcfa(featured.tickets[0]?.price ?? 0)}
                </span>
              </span>
              <span className="rounded-full bg-primary px-4 py-1.5 text-sm font-bold text-primary-foreground">
                Réserver
              </span>
            </div>
          </Link>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Aucun événement dans cette catégorie pour le moment.
          </p>
        )}

        {rest.map((e) => (
          <Link
            key={e.id}
            to="/evenement/$id"
            params={{ id: e.id }}
            className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-2xl border border-border/60 bg-card p-2 shadow-card"
          >
            <img
              src={e.image}
              alt=""
              loading="lazy"
              width={192}
              height={144}
              className="h-18 w-24 rounded-xl object-cover"
            />
            <div className="min-w-0">
              <div className="truncate font-bold">{e.title}</div>
              <div className="truncate text-sm text-muted-foreground">{e.place}</div>
              <div className="text-sm font-bold text-primary">{e.date}</div>
            </div>
          </Link>
        ))}
      </div>
    </WithNav>
  );
}
