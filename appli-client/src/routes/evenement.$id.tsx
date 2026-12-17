import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { CalendarDays, Heart, MapPin, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState, FloatingBack, Stepper } from "@/components/sika";
import { getEvent } from "@/lib/data";
import { formatFcfa, subtotal } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/evenement/$id")({
  loader: ({ params }) => {
    const event = getEvent(params.id);
    if (!event) throw notFound();
    return { title: event.title, about: event.about, image: event.image };
  },
  head: ({ loaderData }) => seo(loaderData?.title ?? "Événement", loaderData?.about ?? "Événement SIKA."),
  notFoundComponent: () => (
    <EmptyState title="Événement introuvable" text="Cet événement n'existe pas ou est terminé." />
  ),
  errorComponent: () => (
    <EmptyState title="Page indisponible" text="Impossible d'afficher cet événement." />
  ),
  component: EventPage,
});

function EventPage() {
  const { id } = Route.useParams();
  const event = getEvent(id);

  const navigate = useNavigate();
  const { toggleFavorite, favorites } = useStore();
  const isFavorite = favorites.includes(`event:${id}`);
  const [qty, setQty] = useState<Record<string, number>>({});
  if (!event) return null;

  const qtyOf = (ticketId: string, index: number) => qty[ticketId] ?? (index === 0 ? 1 : 0);
  const total = subtotal(event.tickets.map((t, i) => ({ price: t.price, qty: qtyOf(t.id, i) })));

  return (
    <div className="pb-28">
      <div className="relative h-60">
        <img
          src={event.image}
          alt={event.title}
          width={1100}
          height={619}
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
              onClick={() => { toggleFavorite(`event:${id}`); toast(isFavorite ? "Retiré des favoris" : "Ajouté aux favoris"); }}
              className="flex size-10 items-center justify-center rounded-full bg-foreground/45 text-background"
            >
              <Heart className={cn("size-5", isFavorite && "fill-current")} />
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 pt-4">
        <h1 className="text-xl font-extrabold">{event.title}</h1>
        <div className="mt-2 flex gap-2">
          {event.tags.map((t) => (
            <span key={t} className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
              {t}
            </span>
          ))}
        </div>
        <p className="mt-4 flex items-center gap-2 text-sm font-medium">
          <CalendarDays className="size-5 text-primary" /> {event.date}
        </p>
        <p className="mt-2 flex items-center gap-2 text-sm font-medium">
          <MapPin className="size-5 text-primary" /> {event.place}
        </p>

        <h2 className="mt-5 font-bold">À propos</h2>
        <p className="mt-1 text-sm text-muted-foreground">{event.about}</p>

        <h2 className="mt-5 font-bold">Billets</h2>
        <ul className="mt-2 divide-y divide-border">
          {event.tickets.map((t, i) => (
            <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-3">
              <span className="truncate text-sm font-semibold">{t.name}</span>
              <span className="text-sm font-extrabold text-primary">{formatFcfa(t.price)}</span>
              <Stepper
                qty={qtyOf(t.id, i)}
                label={t.name}
                onChange={(q) => setQty((s) => ({ ...s, [t.id]: Math.max(0, q) }))}
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="fixed bottom-0 left-1/2 z-30 flex w-full max-w-[430px] -translate-x-1/2 items-center justify-between border-t border-border bg-card px-4 py-4">
        <span className="font-bold">
          Total : <span className="text-primary">{formatFcfa(total)}</span>
        </span>
        <button
          type="button"
          disabled={total === 0}
          onClick={() => {
            const selection = event.tickets
              .map((ticket, index) => ({ id: ticket.id, qty: qtyOf(ticket.id, index) }))
              .filter((ticket) => ticket.qty > 0);
            void navigate({
              to: "/achat-billets",
              search: { eventId: event.id, selection: JSON.stringify(selection) },
            });
          }}
          className="rounded-full bg-primary px-7 py-3 font-bold text-primary-foreground shadow-cta disabled:opacity-50"
        >
          Réserver
        </button>
      </div>
    </div>
  );
}
