import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BedDouble,
  Bus,
  CalendarDays,
  CarFront,
  MapPin,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Rating, WithNav } from "@/components/sika";
import { events, restaurants } from "@/lib/data";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/decouvrir")({
  head: () => seo(
    "Découvrir",
    "Découvrez les restaurants, lounges, boîtes de nuit, hôtels et événements mis en avant sur SIKA.",
  ),
  component: DiscoverPage,
});

const categories = [
  "Tout",
  "Restaurants",
  "Lounges & bars",
  "Boîtes de nuit",
  "Événements & billets",
  "Transports",
  "Voyages & hôtels",
  "Véhicules",
] as const;

type Category = (typeof categories)[number];

const venues = [
  {
    id: "lounge-242",
    name: "Le Lounge 242",
    category: "Lounges & bars" as const,
    description: "Ambiance chic · Cocktails · Musique",
    image: img.lounge,
    rating: "4,6",
    location: "Brazzaville",
    to: "/etablissement/$id" as const,
  },
  {
    id: "club-elegance",
    name: "Club Élégance",
    category: "Boîtes de nuit" as const,
    description: "DJ Live · Soirées spéciales",
    image: img.club,
    rating: "4,5",
    location: "Brazzaville",
    to: "/etablissement/$id" as const,
  },
];

function DiscoverPage() {
  const [category, setCategory] = useState<Category>("Tout");
  const [query, setQuery] = useState("");

  const normalizedQuery = query.trim().toLocaleLowerCase("fr");
  const matches = (...values: string[]) =>
    !normalizedQuery || values.join(" ").toLocaleLowerCase("fr").includes(normalizedQuery);

  const visibleRestaurants = useMemo(
    () => restaurants.filter((item) => matches(item.name, item.cuisine, item.city)),
    [normalizedQuery],
  );
  const visibleVenues = useMemo(
    () => venues.filter((item) => matches(item.name, item.description, item.location)),
    [normalizedQuery],
  );
  const visibleEvents = useMemo(
    () => events.filter((item) => matches(item.title, item.place, ...item.tags)),
    [normalizedQuery],
  );

  const show = (value: Category) => category === "Tout" || category === value;
  const featuredRestaurant = restaurants.find((item) => item.demo) ?? restaurants[0];
  const showFeatured = (category === "Tout" || category === "Restaurants")
    && Boolean(featuredRestaurant)
    && matches(featuredRestaurant.name, featuredRestaurant.cuisine, featuredRestaurant.city);
  const showTransportSection = show("Transports") && matches("transport", "bus", "train", "taxi", "transfert");
  const showTravelSection = show("Voyages & hôtels") && matches("voyage", "hôtel", "hotel", "hébergement", "séjour", "vol", "avion");
  const showVehicleSection = show("Véhicules") && matches("véhicule", "vehicule", "voiture", "location", "réservation automobile");

  const hasResults =
    (show("Restaurants") && visibleRestaurants.length > 0) ||
    (show("Lounges & bars") && visibleVenues.some((item) => item.category === "Lounges & bars")) ||
    (show("Boîtes de nuit") && visibleVenues.some((item) => item.category === "Boîtes de nuit")) ||
    (show("Événements & billets") && visibleEvents.length > 0) ||
    showTransportSection ||
    showTravelSection ||
    showVehicleSection;

  return (
    <WithNav>
      <div className="px-4 pt-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Découvrir</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Les bonnes adresses, les sorties et les événements à ne pas manquer.
        </p>

        <label className="mt-4 flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Restaurant, lounge, événement..."
            aria-label="Rechercher dans Découvrir"
            className="min-w-0 flex-1 bg-transparent text-sm outline-hidden"
          />
          {query ? (
            <button type="button" onClick={() => setQuery("")} className="text-xs font-bold text-primary">
              Effacer
            </button>
          ) : null}
        </label>

        <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              aria-pressed={category === item}
              className={cn(
                "shrink-0 rounded-full px-4 py-2 text-xs font-bold transition",
                category === item
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-card text-foreground",
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {showFeatured && featuredRestaurant ? (
        <section className="mt-6">
          <div className="mb-3 flex items-center justify-between px-4">
            <div>
              <h2 className="text-lg font-extrabold">À découvrir en priorité</h2>
              <p className="text-xs text-muted-foreground">Un aperçu d'emplacement sponsorisé</p>
            </div>
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-extrabold text-primary">
              Exemple · Sponsorisé
            </span>
          </div>
          <Link
            to="/restaurant/$id"
            params={{ id: featuredRestaurant.id }}
            className="mx-4 block overflow-hidden rounded-2xl border border-primary/20 bg-card shadow-card"
          >
            <div className="relative">
              <img
                src={featuredRestaurant.image}
                alt={featuredRestaurant.name}
                width={1100}
                height={619}
                fetchPriority="high"
                className="aspect-[16/8] w-full object-cover"
              />
              <span className="absolute bottom-3 left-3 rounded-full bg-card/95 px-3 py-1.5 text-[10px] font-extrabold text-primary shadow-card">
                Emplacement sponsorisé · Maquette
              </span>
            </div>
            <div className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-extrabold">{featuredRestaurant.name}</h3>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{featuredRestaurant.cuisine}</p>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Rating value={featuredRestaurant.rating} />
                  <span>{featuredRestaurant.city}</span>
                </div>
              </div>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <ArrowRight className="size-4" />
              </span>
            </div>
          </Link>
        </section>
      ) : null}

      {show("Restaurants") ? (
        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between px-4">
            <div>
              <h2 className="text-lg font-extrabold">Restaurants</h2>
              <p className="text-xs text-muted-foreground">Les tables et cuisines à découvrir</p>
            </div>
            <Link to="/restos" className="text-xs font-bold text-primary">Voir tout <ArrowRight className="inline size-3.5" /></Link>
          </div>
          {visibleRestaurants.length ? (
            <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2">
              {visibleRestaurants.map((item) => (
                <Link
                  key={item.id}
                  to="/restaurant/$id"
                  params={{ id: item.id }}
                  className="w-[220px] shrink-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
                >
                  <div className="relative">
                    <img src={item.image} alt={item.name} width={440} height={280} loading="lazy" className="aspect-[16/10] w-full object-cover" />
                    {item.demo ? <span className="absolute left-2 top-2 rounded-full bg-foreground/80 px-2 py-1 text-[9px] font-bold text-background">Partenaire démo</span> : null}
                  </div>
                  <div className="p-3">
                    <h3 className="truncate text-sm font-extrabold">{item.name}</h3>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.cuisine}</p>
                    <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <Rating value={item.rating} />
                      <span>{item.city}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : <EmptyResult text="Aucun restaurant ne correspond à votre recherche." />}
        </section>
      ) : null}

      {show("Lounges & bars") ? (
        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between px-4">
            <div>
              <h2 className="text-lg font-extrabold">Lounges & bars</h2>
              <p className="text-xs text-muted-foreground">Des lieux pour se retrouver</p>
            </div>
            <Link to="/lounge" className="text-xs font-bold text-primary">Voir tout <ArrowRight className="inline size-3.5" /></Link>
          </div>
          <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2">
            {visibleVenues.filter((item) => item.category === "Lounges & bars").map((item) => (
              <VenueCard key={item.id} venue={item} />
            ))}
            {!visibleVenues.some((item) => item.category === "Lounges & bars") ? <EmptyResult text="Aucun lounge ne correspond à votre recherche." /> : null}
          </div>
        </section>
      ) : null}

      {show("Boîtes de nuit") ? (
        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between px-4">
            <div>
              <h2 className="text-lg font-extrabold">Boîtes de nuit</h2>
              <p className="text-xs text-muted-foreground">Les soirées et clubs</p>
            </div>
            <Link to="/boite-de-nuit" className="text-xs font-bold text-primary">Voir tout <ArrowRight className="inline size-3.5" /></Link>
          </div>
          <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2">
            {visibleVenues.filter((item) => item.category === "Boîtes de nuit").map((item) => (
              <VenueCard key={item.id} venue={item} />
            ))}
            {!visibleVenues.some((item) => item.category === "Boîtes de nuit") ? <EmptyResult text="Aucune boîte de nuit ne correspond à votre recherche." /> : null}
          </div>
        </section>
      ) : null}

      {show("Événements & billets") ? (
        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between px-4">
            <div>
              <h2 className="text-lg font-extrabold">Événements & billets</h2>
              <p className="text-xs text-muted-foreground">Concerts, spectacles et rendez-vous</p>
            </div>
            <Link to="/billets" className="text-xs font-bold text-primary">Voir tout <ArrowRight className="inline size-3.5" /></Link>
          </div>
          {visibleEvents.length ? (
            <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2">
              {visibleEvents.map((event) => (
                <Link
                  key={event.id}
                  to="/evenement/$id"
                  params={{ id: event.id }}
                  className="w-[250px] shrink-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
                >
                  <img src={event.image} alt={event.title} width={500} height={300} loading="lazy" className="aspect-[16/10] w-full object-cover" />
                  <div className="p-3">
                    <h3 className="truncate text-sm font-extrabold">{event.title}</h3>
                    <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{event.date}</div>
                    <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="size-3.5" />{event.place}</div>
                  </div>
                </Link>
              ))}
            </div>
          ) : <EmptyResult text="Aucun événement ne correspond à votre recherche." />}
        </section>
      ) : null}

      {showTravelSection ? (
        <section className="mt-7 px-4">
          <div className="mb-3">
            <h2 className="text-lg font-extrabold">Voyages & hôtels</h2>
            <p className="text-xs text-muted-foreground">Préparez votre prochain séjour</p>
          </div>
          <Link to="/voyages" className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-sky/10 text-sky"><BedDouble className="size-6" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">Rechercher un vol, un hôtel ou un séjour</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">Destinations, dates et hébergements</span>
            </span>
            <ArrowRight className="size-5 text-primary" />
          </Link>
        </section>
      ) : null}

      {showTransportSection ? (
        <section className="mt-7 px-4">
          <h2 className="text-lg font-extrabold">Transports</h2>
          <p className="mb-3 text-xs text-muted-foreground">Bus, train, taxi et transferts</p>
          <Link to="/transports" className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-sky/10 text-sky"><Bus className="size-6" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">Rechercher un trajet</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">Comparez les options de déplacement</span>
            </span>
            <ArrowRight className="size-5 text-primary" />
          </Link>
        </section>
      ) : null}

      {showVehicleSection ? (
        <section className="mt-7 px-4">
          <h2 className="text-lg font-extrabold">Véhicules</h2>
          <p className="mb-3 text-xs text-muted-foreground">Réservez un véhicule selon vos besoins</p>
          <Link to="/reservation-vehicule" className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-orange/10 text-orange"><CarFront className="size-6" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">Réserver un véhicule</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">Citadine, berline, SUV, minibus...</span>
            </span>
            <ArrowRight className="size-5 text-primary" />
          </Link>
        </section>
      ) : null}

      {!hasResults ? (
        <div className="px-4 py-16 text-center">
          <Search className="mx-auto size-9 text-muted-foreground" />
          <h2 className="mt-3 font-extrabold">Aucun résultat</h2>
          <p className="mt-1 text-sm text-muted-foreground">Essayez un autre mot ou une autre catégorie.</p>
          <button type="button" onClick={() => { setQuery(""); setCategory("Tout"); }} className="mt-4 text-sm font-bold text-primary">Réinitialiser</button>
        </div>
      ) : null}

      <div className="h-6" />
    </WithNav>
  );
}

function VenueCard({ venue }: { venue: (typeof venues)[number] }) {
  return (
    <Link
      to={venue.to}
      params={{ id: venue.id }}
      className="w-[220px] shrink-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
    >
      <img src={venue.image} alt={venue.name} width={440} height={280} loading="lazy" className="aspect-[16/10] w-full object-cover" />
      <div className="p-3">
        <h3 className="truncate text-sm font-extrabold">{venue.name}</h3>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{venue.description}</p>
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><Rating value={venue.rating} /><span>{venue.location}</span></div>
      </div>
    </Link>
  );
}

function EmptyResult({ text }: { text: string }) {
  return <p className="px-4 py-5 text-sm text-muted-foreground">{text}</p>;
}
