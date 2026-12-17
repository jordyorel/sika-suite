import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Bike, Check, ChefHat, Home, MessageCircle, Package, Phone, ShoppingBag } from "lucide-react";
import { toast } from "sonner";

import { BottomAction, card, ctaGhost, EmptyState, FauxMap, Rating, TopBar } from "@/components/sika";
import { getDish, restaurant } from "@/lib/data";
import { img } from "@/lib/images";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

type Step = "attente" | "preparation" | "livraison";

export const Route = createFileRoute("/suivi")({
  validateSearch: (s: Record<string, unknown>): { etape?: Step; id?: string } => ({
    ...(s["etape"] === "livraison" ? { etape: "livraison" } : s["etape"] === "preparation" ? { etape: "preparation" } : {}),
    ...(typeof s["id"] === "string" ? { id: s["id"] } : {}),
  }),
  head: () => seo("Suivi de commande", "Suivez la préparation et la livraison de votre commande."),
  component: TrackingPage,
});

function Contact() {
  return (
    <span className="max-w-24 text-right text-[10px] leading-tight text-muted-foreground">
      Coordonnées disponibles après attribution du livreur
    </span>
  );
}

function TrackingPage() {
  const { etape = "attente", id } = Route.useSearch();
  const store = useStore();
  const order = id ? store.orders.find((item) => item.id === id) ?? (store.order?.id === id ? store.order : null) : store.order;
  const navigate = useNavigate();
  if (!order) {
    return <EmptyState title="Aucune commande en cours" text="Passez une commande pour la suivre ici." />;
  }
  const current = etape === "attente" ? 1 : etape === "preparation" ? 2 : 3;
  const steps = [
    { label: "Commande enregistrée", icon: Check },
    { label: etape === "attente" ? "Attente du restaurant" : "Restaurant accepté", icon: Check },
    { label: "Préparation", icon: ChefHat },
    { label: "En livraison", icon: Bike },
    { label: "Livrée", icon: Package },
  ];

  return (
    <div className="pb-28">
      <TopBar title="Suivi de commande" subtitle={order.id} />

      <ol className="grid grid-cols-5 px-2 pt-2">
        {steps.map((s, i) => (
          <li key={s.label} className="relative flex flex-col items-center text-center">
            {i > 0 ? (
              <span
                className={cn(
                  "absolute top-4 right-1/2 h-0.5 w-full",
                  i <= current ? "bg-primary" : "bg-border",
                )}
              />
            ) : null}
            <span
              className={cn(
                "relative z-10 flex size-8 items-center justify-center rounded-full",
                i <= current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {i < current ? <Check className="size-4" strokeWidth={3} /> : <s.icon className="size-4" />}
            </span>
            <span
              className={cn(
                "mt-2 px-1 text-xs font-semibold",
                i === current ? "text-primary" : i > current && "text-muted-foreground",
              )}
            >
              {s.label}
            </span>
          </li>
        ))}
      </ol>

      {etape === "attente" ? (
        <div className="space-y-3 px-4 pt-6">
          <div className="flex items-center gap-3 rounded-2xl bg-secondary p-4">
            <ShoppingBag className="size-9 shrink-0 text-orange" />
            <div>
              <div className="font-bold">En attente de l’acceptation du restaurant</div>
              <p className="text-sm text-muted-foreground">Votre paiement est simulé et la commande a été transmise. Le restaurant doit encore accepter la commande avant de commencer la préparation.</p>
            </div>
          </div>
          <div className={cn(card, "p-4")}>
            <div className="font-bold">{restaurant.name}</div>
            <div className="mt-1 text-sm text-muted-foreground">Demande envoyée · {order.id}</div>
            {order.lines.map((line) => (
              <div key={line.id} className="mt-2 text-sm">{getDish(line.id)?.name} ×{line.qty}</div>
            ))}
          </div>
        </div>
      ) : etape === "preparation" ? (
        <div className="space-y-3 px-4 pt-6">
          <div className="flex items-center gap-3 rounded-2xl bg-secondary p-4">
            <ShoppingBag className="size-9 shrink-0 text-orange" />
            <div>
              <div className="font-bold">Votre commande est en préparation</div>
              <p className="text-sm text-muted-foreground">
                Le restaurant prépare actuellement votre plat.
              </p>
            </div>
          </div>
          <div className={cn(card, "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 p-3")}>
            <img
              src={restaurant.image}
              alt=""
              width={96}
              height={96}
              className="size-12 rounded-xl object-cover"
            />
            <div className="min-w-0">
              <div className="truncate font-bold">{restaurant.name}</div>
              <div className="text-sm text-muted-foreground">
                {restaurant.city} · {restaurant.distance}
              </div>
            </div>
            <Contact />
          </div>
          <div className={cn(card, "p-4")}>
            {order.lines.map((l) => (
              <div key={l.id} className="font-bold">
                {getDish(l.id)?.name} ×{l.qty}
              </div>
            ))}
            <div className="mt-3 border-t border-border pt-3">
              Montant simulé : <span className="font-extrabold text-primary">{formatFcfa(order.total)}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="pt-6">
          <FauxMap className="h-72">
            <svg className="absolute inset-0 size-full" viewBox="0 0 400 300" aria-hidden="true">
              <path
                d="M150 185 220 200 300 235 330 190 350 110"
                className="fill-none stroke-primary"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="absolute top-[52%] left-[30%] flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-card">
              <Bike className="size-6" />
            </span>
            <span className="absolute top-[28%] right-[8%] flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-card">
              <Home className="size-5" />
            </span>
            <div className="absolute top-4 right-4 rounded-xl bg-card px-4 py-2 shadow-card">
              <div className="text-xs font-semibold">Estimation · démo</div>
              <div className="font-extrabold text-primary">12 – 15 min</div>
            </div>
          </FauxMap>
          <div className="px-4">
            <div
              className={cn(
                card,
                "relative -mt-6 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 p-3",
              )}
            >
              <img
                src={img.driver}
                alt="Portrait du livreur"
                width={112}
                height={112}
                className="size-14 rounded-full object-cover"
              />
              <div>
                <div className="text-xs text-muted-foreground">Livré par</div>
                <div className="font-bold">Livreur de démonstration</div>
                <span className="text-[10px] text-muted-foreground">Profil de démonstration</span>
              </div>
              <Contact />
            </div>
          </div>
        </div>
      )}

      <BottomAction>
        <p className="text-center text-xs text-muted-foreground">Démonstration : faites avancer chaque étape manuellement.</p>
        {etape === "attente" ? (
          <button type="button" onClick={() => { store.setOrderStatus(order.id, "accepted"); void navigate({ to: "/suivi", search: { etape: "preparation", id: order.id } }); }} className={ctaGhost}>
            Simuler l’acceptation du restaurant
          </button>
        ) : etape === "preparation" && order.mode === "livraison" ? (
          <button type="button" onClick={() => { store.setOrderStatus(order.id, "in_delivery"); void navigate({ to: "/suivi", search: { etape: "livraison", id: order.id } }); }} className={ctaGhost}>
            Simuler le départ du livreur
          </button>
        ) : etape === "preparation" ? (
          <button type="button" onClick={() => { store.setOrderStatus(order.id, "delivered"); void navigate({ to: "/livree", search: { id: order.id } }); }} className={ctaGhost}>
            Simuler la commande prête à retirer
          </button>
        ) : (
          <button type="button" onClick={() => { store.setOrderStatus(order.id, "delivered"); void navigate({ to: "/livree" }); }} className={ctaGhost}>
            Simuler l’arrivée du livreur
          </button>
        )}
      </BottomAction>
    </div>
  );
}
