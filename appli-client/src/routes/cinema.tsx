import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, MapPin, Play } from "lucide-react";
import { toast } from "sonner";

import { ServiceBar, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

const tabs = [
  { id: "affiche", label: "À l'affiche" },
  { id: "prochainement", label: "Prochainement" },
  { id: "promotions", label: "Promotions" },
] as const;
type Tab = (typeof tabs)[number]["id"];

export const Route = createFileRoute("/cinema")({
  validateSearch: (s: Record<string, unknown>): { vue?: Tab } => {
    const t = tabs.find((x) => x.id === s["vue"]);
    return t && t.id !== "affiche" ? { vue: t.id } : {};
  },
  head: () => seo("Cinéma", "Films à l'affiche, séances et réservations dans les cinémas de Brazzaville."),
  component: CinemaPage,
});

function CinemaPage() {
  const { vue = "affiche" } = Route.useSearch();
  return (
    <WithNav>
      <ServiceBar title="Cinéma" />
      <div className="no-scrollbar flex gap-5 overflow-x-auto border-b border-border px-4">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to="/cinema"
            search={t.id === "affiche" ? {} : { vue: t.id }}
            replace
            className={cn(
              "shrink-0 border-b-2 pb-2 text-sm font-bold",
              vue === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {vue === "affiche" ? (
        <div className="px-4 pt-4">
          <div className="relative isolate overflow-hidden rounded-2xl text-brand-foreground shadow-card">
            <img
              src={img.movie}
              alt="Affiche du film Gladiator II"
              width={1100}
              height={1375}
              fetchPriority="high"
              className="aspect-[4/5] w-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between bg-linear-to-t from-brand to-transparent p-4 pt-16">
              <div>
                <h2 className="text-2xl font-extrabold">Gladiator II</h2>
                <p className="text-sm">Action · 2h 28min</p>
              </div>
              <button
                type="button"
                aria-label="Voir la bande-annonce"
                onClick={() => toast("Bande-annonce bientôt disponible")}
                className="flex size-10 items-center justify-center rounded-full bg-brand-foreground/25"
              >
                <Play className="size-5 fill-current" />
              </button>
            </div>
          </div>

          <h2 className="mt-5 font-bold">Séances aujourd'hui</h2>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {["14:00", "17:00", "20:30"].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => toast.success(`Séance de ${h} sélectionnée`)}
                className="rounded-xl border border-border bg-card py-3 font-bold shadow-card"
              >
                {h}
              </button>
            ))}
          </div>

          <ul className="mt-4 space-y-2">
            {[
              ["Canal Olympia Brazzaville", "2,8 km"],
              ["Ciné Star", "4,1 km"],
            ].map(([name, km]) => (
              <li
                key={name}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card"
              >
                <MapPin className="size-5 text-primary" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{name}</div>
                  <div className="text-xs text-muted-foreground">{km}</div>
                </div>
                <ChevronRight className="size-5" />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="px-8 py-16 text-center text-sm text-muted-foreground">
          {vue === "prochainement"
            ? "Les prochaines sorties seront annoncées ici."
            : "Aucune promotion cinéma en ce moment."}
        </p>
      )}
    </WithNav>
  );
}
