import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { CalendarDays, Clock, MapPin, Music2, Users } from "lucide-react";

import { cta, EmptyState, FloatingBack, Rating } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

const venues = {
  "lounge-242": {
    id: "lounge-242",
    name: "Le Lounge 242",
    kind: "lounge" as const,
    category: "Lounge & bar",
    tagline: "Ambiance chic · Cocktails · Musique",
    rating: "4,6",
    reviews: "238 avis",
    distance: "1,8 km",
    image: img.lounge,
    description: "Un espace de détente pour se retrouver, écouter de la musique et profiter d’une soirée dans une ambiance élégante.",
    hours: "Tous les jours · 17h à 02h",
    facilities: ["Réservation de table", "Musique live", "Espace groupe"],
  },
  "club-elegance": {
    id: "club-elegance",
    name: "Club Élégance",
    kind: "nightclub" as const,
    category: "Boîte de nuit",
    tagline: "DJ Live · Soirées spéciales",
    rating: "4,5",
    reviews: "196 avis",
    distance: "3,2 km",
    image: img.club,
    description: "Un lieu de sortie pour les soirées DJ, les événements spéciaux et les réservations de groupe.",
    hours: "Vendredi à dimanche · 21h à 05h",
    facilities: ["Réservation de table", "DJ live", "Soirées à thème"],
  },
};

export const Route = createFileRoute("/etablissement/$id")({
  loader: ({ params }) => {
    const venue = venues[params.id as keyof typeof venues];
    if (!venue) throw notFound();
    return { title: venue.name, description: venue.description };
  },
  head: ({ loaderData }) => seo(loaderData?.title ?? "Établissement", loaderData?.description ?? "Découvrez un établissement sur SIKA."),
  notFoundComponent: () => <EmptyState title="Établissement introuvable" text="Cette fiche n’est plus disponible." />,
  component: VenueDetailsPage,
});

function VenueDetailsPage() {
  const { id } = Route.useParams();
  const venue = venues[id as keyof typeof venues];
  if (!venue) return null;

  return (
    <div className="pb-8">
      <div className="relative h-64">
        <img src={venue.image} alt={venue.name} width={1100} height={619} className="size-full object-cover" />
        <div className="absolute inset-x-0 top-0 p-4"><FloatingBack /></div>
        <span className="absolute bottom-4 left-4 rounded-full bg-card px-3 py-1 text-xs font-bold text-primary">{venue.category}</span>
      </div>
      <div className="px-4 pt-4">
        <h1 className="text-2xl font-extrabold">{venue.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{venue.tagline}</p>
        <div className="mt-3 flex items-center gap-3 text-sm"><Rating value={venue.rating} /><span className="text-xs text-muted-foreground">{venue.reviews}</span><span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="size-3.5" />{venue.distance}</span></div>
        <h2 className="mt-6 font-extrabold">À propos</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{venue.description}</p>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-border/60 bg-card p-3"><Clock className="size-5 text-primary" /><div className="mt-2 text-xs font-bold">Horaires</div><div className="mt-1 text-xs text-muted-foreground">{venue.hours}</div></div>
          <div className="rounded-xl border border-border/60 bg-card p-3"><MapPin className="size-5 text-primary" /><div className="mt-2 text-xs font-bold">Localisation</div><div className="mt-1 text-xs text-muted-foreground">Brazzaville · {venue.distance}</div></div>
        </div>

        <h2 className="mt-6 font-extrabold">Services</h2>
        <ul className="mt-2 space-y-2">
          {venue.facilities.map((facility) => <li key={facility} className="flex items-center gap-2 text-sm"><span className="flex size-7 items-center justify-center rounded-full bg-secondary text-primary"><Music2 className="size-4" /></span>{facility}</li>)}
        </ul>

        <div className="mt-6 rounded-2xl bg-secondary p-4">
          <div className="flex items-center gap-2 font-bold"><Users className="size-5 text-primary" /> Réservation de groupe</div>
          <p className="mt-1 text-xs text-muted-foreground">Indiquez le nombre de personnes, la date et l’heure souhaitées. L’établissement devra confirmer votre demande.</p>
        </div>
        <Link to="/reservation" search={{ venue: venue.name, kind: venue.kind }} className={cn(cta, "mt-6")}><CalendarDays className="size-5" /> Réserver une table</Link>
      </div>
    </div>
  );
}
