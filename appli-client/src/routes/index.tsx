import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  BedDouble,
  Bell,
  Bus,
  CalendarDays,
  CarFront,
  ChevronDown,
  Disc3,
  Flame,
  Headphones,
  MapPin,
  Martini,
  Plane,
  Search,
  SlidersHorizontal,
  Ticket,
  Utensils,
} from "lucide-react";
import { useEffect, useState } from "react";

import { IconTile, Logo, WithNav } from "@/components/sika";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deals, events } from "@/lib/data";
import { img } from "@/lib/images";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () =>
    seo(
      "Sortir · Dîner · Voyager",
      "Billets, restaurants, lounges, boîtes de nuit, transports, hôtels et véhicules sur Sika Suite.",
    ),
  component: Index,
});

const slides = [
  {
    tag: "Événements",
    icon: CalendarDays,
    title: "Grand Concert",
    accent: "à Brazzaville",
    lines: [
      { icon: CalendarDays, text: "Sam. 27 Déc. · 20h00" },
      { icon: MapPin, text: "Stade Municipal" },
    ],
    image: img.concert,
    to: "/evenement/$id",
  },
  {
    tag: "Lounge",
    icon: Martini,
    title: "Votre prochain moment",
    accent: "de détente",
    lines: [{ icon: null, text: "Le Lounge 242 · Ambiance chic" }],
    image: img.lounge,
    to: "/lounge",
  },
  {
    tag: "Boîte de nuit",
    icon: Headphones,
    title: "Les nuits prennent vie",
    accent: "au Club Élégance",
    lines: [{ icon: null, text: "DJ Live · Soirées spéciales" }],
    image: img.club,
    to: "/boite-de-nuit",
  },
  {
    tag: "Voyages & hôtels",
    icon: Plane,
    title: "Voyagez, séjournez",
    accent: "et explorez",
    lines: [{ icon: null, text: "Vols · Hôtels · Séjours" }],
    image: img.plane,
    to: "/voyages",
  },
  {
    tag: "Transports",
    icon: Bus,
    title: "Déplacez-vous",
    accent: "en toute simplicité",
    lines: [{ icon: null, text: "Bus · Train · Taxi · Transferts" }],
    image: img.bus,
    to: "/transports",
  },
] as const;

const homeServices = [
  { to: "/billets", label: "Billets & événements", icon: Ticket, tone: "primary" },
  { to: "/restos", label: "Restaurants", icon: Utensils, tone: "orange" },
  { to: "/lounge", label: "Lounge & bars", icon: Martini, tone: "violet" },
  { to: "/boite-de-nuit", label: "Boîte de nuit", icon: Disc3, tone: "violet" },
  { to: "/transports", label: "Transports", icon: Bus, tone: "sky" },
  { to: "/voyages", label: "Voyages & hôtels", icon: Plane, tone: "sky" },
  { to: "/voyages", label: "Hôtels", icon: BedDouble, tone: "success" },
  { to: "/reservation-vehicule", label: "Réserver un véhicule", icon: CarFront, tone: "success" },
] as const;

const cities = ["Brazzaville", "Pointe-Noire", "Dolisie"];

function HomeHeader() {
  const { city, set, notifications } = useStore();
  const unreadNotifications = notifications.filter((item) => !item.read).length;

  return (
    <header className="flex items-center justify-between gap-3 bg-background px-5 pt-4 pb-3">
      <Logo />
      <div className="flex shrink-0 items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1 rounded-full border border-violet/20 bg-card px-3 py-2 text-xs font-bold shadow-sm">
            <MapPin className="size-4 text-violet" />
            {city}
            <ChevronDown className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {cities.map((item) => (
              <DropdownMenuItem key={item} onSelect={() => set({ city: item })}>
                {item}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Link
          to="/notifications"
          aria-label="Notifications"
          className="relative flex size-9 items-center justify-center rounded-full text-foreground"
        >
          <Bell className="size-5" />
          {unreadNotifications > 0 ? (
            <span className="absolute right-0 top-0 flex size-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-white">
              {unreadNotifications > 9 ? "9+" : unreadNotifications}
            </span>
          ) : null}
        </Link>
      </div>
    </header>
  );
}

function Banner() {
  const [index, setIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setTimeout(() => {
      setIndex((current) => (current + 1) % slides.length);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [index, reducedMotion]);

  const slide = slides[index] ?? slides[0];
  const eventLink = slide.to === "/evenement/$id";

  return (
    <section
      aria-label="À la une"
      className="relative mx-4 isolate h-[300px] overflow-hidden rounded-[24px] bg-brand text-brand-foreground shadow-card"
    >
      {slides.map((item, i) => (
        <img
          key={item.tag}
          src={item.image}
          alt=""
          width={1100}
          height={619}
          fetchPriority={i === index ? "high" : "low"}
          className={cn(
            "absolute inset-0 -z-20 size-full object-cover object-[76%_center] transition-opacity duration-700",
            i === index ? "opacity-100" : "opacity-0",
          )}
        />
      ))}
      <div className="absolute inset-0 -z-10 bg-linear-to-r from-brand/95 via-brand/75 to-brand/10" />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-32 bg-linear-to-t from-brand/75 to-transparent" />

      <div className="px-5 pt-5">
        {eventLink ? (
          <Link to="/evenement/$id" params={{ id: "grand-concert" }} className="block max-w-[330px]">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white">
              <slide.icon className="size-4" />
              {slide.tag}
            </span>
            <h1 className="mt-3 text-[30px] leading-[1.06] font-extrabold tracking-tight text-white drop-shadow-sm">
              {slide.title}
              <span className="mt-0.5 block text-gold">{slide.accent}</span>
            </h1>
            <ul className="mt-3 space-y-1.5 text-sm font-semibold text-white/95">
              {slide.lines.map((line) => (
                <li key={line.text} className="flex items-center gap-2">
                  {line.icon ? <line.icon className="size-4 shrink-0" /> : null}
                  {line.text}
                </li>
              ))}
            </ul>
          </Link>
        ) : (
          <Link to={slide.to} className="block max-w-[330px]">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white">
              <slide.icon className="size-4" />
              {slide.tag}
            </span>
            <h1 className="mt-3 text-[30px] leading-[1.06] font-extrabold tracking-tight text-white drop-shadow-sm">
              {slide.title}
              <span className="mt-0.5 block text-gold">{slide.accent}</span>
            </h1>
            <ul className="mt-3 space-y-1.5 text-sm font-semibold text-white/95">
              {slide.lines.map((line) => (
                <li key={line.text} className="flex items-center gap-2">
                  {line.icon ? <line.icon className="size-4 shrink-0" /> : null}
                  {line.text}
                </li>
              ))}
            </ul>
          </Link>
        )}

        {eventLink ? (
          <Link
            to="/evenement/$id"
            params={{ id: "grand-concert" }}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-gold px-5 text-sm font-extrabold text-gold-foreground shadow-card"
          >
            Réserver vos billets <ArrowRight className="size-4" />
          </Link>
        ) : (
          <Link
            to={slide.to}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-gold px-5 text-sm font-extrabold text-gold-foreground shadow-card"
          >
            Découvrir <ArrowRight className="size-4" />
          </Link>
        )}
      </div>

      <div className="absolute inset-x-0 bottom-3 flex items-center gap-2 px-5" aria-label="Progression des bannières">
        {slides.map((item, i) => (
          <button
            key={item.tag}
            type="button"
            aria-label={`Afficher la bannière ${i + 1} : ${item.tag}`}
            aria-current={i === index ? "true" : undefined}
            onClick={() => setIndex(i)}
            className="flex h-5 flex-1 items-center"
          >
            <span className="block h-1 w-full overflow-hidden rounded-full bg-white/45">
              {i === index ? (
                <span
                  key={index}
                  className={cn(
                    "block h-full w-full origin-left rounded-full bg-violet",
                    !reducedMotion && "animate-[sika-progress_5s_linear_forwards]",
                  )}
                />
              ) : null}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Index() {
  const [searchTerm, setSearchTerm] = useState("");
  const navigate = useNavigate();
  const { count } = useStore();
  const featuredEvent = events.find((event) => event.id === "festival-musique") ?? events[0];
  const featuredDeal = deals[0];

  return (
    <WithNav>
      <HomeHeader />
      <Banner />

      <main className="relative z-10 bg-background px-4 pt-4">
        <div className="flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            aria-label="Rechercher"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && searchTerm.trim()) {
                void navigate({ to: "/recherche", search: { q: searchTerm.trim() } });
              }
            }}
            onFocus={() => {
              if (!searchTerm.trim()) void navigate({ to: "/recherche" });
            }}
            placeholder="Rechercher un restaurant, un événement, un hôtel..."
            className="min-w-0 flex-1 bg-transparent text-xs outline-hidden placeholder:text-muted-foreground"
          />
          <button
            type="button"
            aria-label="Ouvrir la recherche et les filtres"
            onClick={() => void navigate({ to: "/recherche" })}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-foreground"
          >
            <SlidersHorizontal className="size-5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-x-1.5 gap-y-3 px-0.5">
          {homeServices.map((service) => (
            <Link
              key={service.label}
              to={service.to}
              className="flex min-h-[76px] flex-col items-center justify-start gap-1.5 text-center transition active:scale-95"
            >
              <IconTile icon={service.icon} tone={service.tone} className="size-[52px] rounded-[18px]" />
              <span className="max-w-[92px] text-[10px] leading-[1.1] font-bold">{service.label}</span>
            </Link>
          ))}
        </div>

        <section className="mt-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-extrabold">À ne pas manquer</h2>
            <Link to="/billets" className="text-xs font-extrabold text-primary">
              Voir tout <ArrowRight className="inline size-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Link
              to="/evenement/$id"
              params={{ id: featuredEvent.id }}
              className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
            >
              <div className="relative">
                <img
                  src={featuredEvent.image}
                  alt={featuredEvent.title}
                  width={520}
                  height={300}
                  loading="lazy"
                  className="aspect-[5/4] w-full object-cover"
                />
                <span className="absolute left-2 top-2 rounded-full bg-violet px-2.5 py-1 text-[9px] font-extrabold text-white">
                  Événement
                </span>
              </div>
              <div className="p-2.5">
                <h3 className="truncate text-xs font-extrabold">{featuredEvent.title}</h3>
                <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                  <CalendarDays className="size-3" /> {featuredEvent.date}
                </div>
                <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                  <MapPin className="size-3" /> {featuredEvent.place}
                </div>
              </div>
            </Link>

            <Link
              to="/etablissement/$id"
              params={{ id: "lounge-242" }}
              className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
            >
              <div className="relative">
                <img
                  src={img.lounge}
                  alt="Le Lounge 242"
                  width={520}
                  height={300}
                  loading="lazy"
                  className="aspect-[5/4] w-full object-cover"
                />
                <span className="absolute left-2 top-2 rounded-full bg-violet px-2.5 py-1 text-[9px] font-extrabold text-white">
                  Lounge
                </span>
              </div>
              <div className="p-2.5">
                <h3 className="truncate text-xs font-extrabold">Le Lounge 242</h3>
                <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                  <MapPin className="size-3" /> Brazzaville
                </p>
                <p className="mt-1 truncate text-[10px] text-muted-foreground">Ambiance chic · Musique</p>
              </div>
            </Link>
          </div>
        </section>

        {featuredDeal ? (
          <section className="mt-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flame className="size-5 text-primary" />
                <h2 className="text-lg font-extrabold">Bonnes affaires</h2>
              </div>
              <Link to="/offres" className="text-xs font-extrabold text-primary">
                Voir tout <ArrowRight className="inline size-3.5" />
              </Link>
            </div>
            <Link
              to="/plat/$id"
              params={{ id: featuredDeal.id }}
              className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-2.5 shadow-card"
            >
              <div className="relative size-[94px] shrink-0 overflow-hidden rounded-xl">
                <img src={featuredDeal.image} alt={featuredDeal.name} width={220} height={220} loading="lazy" className="size-full object-cover" />
                {featuredDeal.discount ? (
                  <span className="absolute left-1 top-1 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                    -{featuredDeal.discount}%
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 text-xs font-extrabold">{featuredDeal.name}</h3>
                <p className="mt-1 line-clamp-1 text-[10px] text-muted-foreground">{featuredDeal.desc}</p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-sm font-extrabold text-primary">{formatFcfa(featuredDeal.price)}</span>
                  {featuredDeal.oldPrice ? (
                    <span className="text-[10px] text-muted-foreground line-through">{formatFcfa(featuredDeal.oldPrice)}</span>
                  ) : null}
                </div>
              </div>
              <ArrowRight className="size-4 shrink-0 text-primary" />
            </Link>
          </section>
        ) : null}

        <section className="mt-5 pb-6">
          <Link
            to="/voyages"
            className="relative block min-h-[150px] overflow-hidden rounded-2xl border border-violet/20 bg-brand shadow-card"
          >
            <img
              src={img.plane}
              alt="Voyages et séjours"
              width={1000}
              height={420}
              loading="lazy"
              className="absolute inset-0 size-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-linear-to-r from-brand/90 via-brand/55 to-brand/5" />
            <div className="relative max-w-[68%] p-4 text-white">
              <h2 className="text-xl leading-tight font-extrabold">Voyagez, séjournez et explorez</h2>
              <p className="mt-1 text-xs font-semibold text-white/90">Vols · Hôtels · Séjours</p>
              <span className="mt-3 inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-xs font-extrabold text-violet">
                Découvrir <ArrowRight className="size-3.5" />
              </span>
            </div>
          </Link>
        </section>
      </main>
    </WithNav>
  );
}
