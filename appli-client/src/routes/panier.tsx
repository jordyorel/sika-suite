import { createFileRoute, Link } from "@tanstack/react-router";
import { Bike, Info, ShoppingBag, Trash2 } from "lucide-react";

import { BottomAction, cta, Radio, Stepper, TopBar, WithNav } from "@/components/sika";
import { getDish } from "@/lib/data";
import { deliveryFee, formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/panier")({
  head: () => seo("Mon panier", "Vérifiez votre commande et choisissez la livraison ou le retrait."),
  component: CartPage,
});

function CartPage() {
  const { lines, mode, orderSource, set, setQty, sub, total } = useStore();

  if (lines.length === 0) {
    return (
      <WithNav>
        <TopBar title="Mon panier" />
        <div className="flex flex-col items-center px-8 py-20 text-center">
          <ShoppingBag className="size-12 text-muted-foreground" />
          <h2 className="mt-4 text-lg font-bold">Votre panier est vide</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Ajoutez un plat depuis un restaurant pour commencer.
          </p>
          <Link to="/restaurant/$id" params={{ id: "le-palais" }} className={cn(cta, "mt-6 w-auto")}>
            Voir le menu du Palais
          </Link>
        </div>
      </WithNav>
    );
  }

  const options = orderSource === "qr"
    ? [
        { id: "retrait", title: "À emporter", sub: "À récupérer au comptoir", icon: ShoppingBag },
        { id: "surplace", title: "Sur place", sub: "Servie à votre table", icon: ShoppingBag },
      ] as const
    : [
        { id: "livraison", title: "Livraison à domicile", sub: "20 – 35 min", icon: Bike },
        { id: "retrait", title: "Retrait sur place", sub: "Prêt en 10 – 15 min", icon: ShoppingBag },
      ] as const;

  return (
    <div className="pb-28">
      <TopBar title="Mon panier" />
      <div className="px-4">
        <ul className="divide-y divide-border">
          {lines.map((l) => {
            const dish = getDish(l.id);
            if (!dish) return null;
            return (
              <li key={l.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-3 py-3">
                <img
                  src={dish.image}
                  alt=""
                  width={160}
                  height={128}
                  className="h-16 w-20 rounded-xl object-cover"
                />
                <div className="min-w-0">
                  <div className="truncate font-bold">{dish.name}</div>
                  <div className="font-extrabold text-primary">{formatFcfa(dish.price)}</div>
                </div>
                <div className="flex flex-col items-end justify-between gap-2">
                  <button
                    type="button"
                    aria-label={`Supprimer ${dish.name}`}
                    onClick={() => setQty(l.id, 0)}
                  >
                    <Trash2 className="size-5" />
                  </button>
                  <Stepper qty={l.qty} onChange={(q) => setQty(l.id, q)} label={dish.name} />
                </div>
              </li>
            );
          })}
        </ul>

        <div role="radiogroup" aria-labelledby="recevoir" className="mt-4 space-y-2">
          <h2 id="recevoir" className="rounded-2xl bg-secondary px-4 py-3 font-bold">
            {orderSource === "qr" ? "Souhaitez-vous emporter ou consommer sur place ?" : "Comment souhaitez-vous recevoir votre commande ?"}
          </h2>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={mode === o.id}
              onClick={() => set({ mode: o.id })}
              className={cn(
                "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border bg-card p-3 text-left shadow-card",
                mode === o.id ? "border-primary" : "border-border/60",
              )}
            >
              <span className="flex size-11 items-center justify-center rounded-xl bg-accent text-primary">
                <o.icon className="size-6" />
              </span>
              <span>
                <span className="block font-bold">{o.title}</span>
                <span className="text-sm text-muted-foreground">{o.sub}</span>
              </span>
              <Radio checked={mode === o.id} />
            </button>
          ))}
        </div>

        <dl className="mt-6 space-y-3">
          <div className="flex justify-between">
            <dt>Sous-total</dt>
            <dd className="font-bold">{formatFcfa(sub)}</dd>
          </div>
          {mode === "livraison" ? (
            <div className="flex justify-between">
              <dt className="flex items-center gap-1.5">
                Frais de livraison <Info className="size-4 text-muted-foreground" />
              </dt>
              <dd className="font-bold">{formatFcfa(deliveryFee(mode))}</dd>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-border pt-3 text-lg font-extrabold">
            <dt>Total à payer</dt>
            <dd className="text-primary">{formatFcfa(total)}</dd>
          </div>
        </dl>
      </div>

      <BottomAction>
        <Link to={mode === "livraison" ? "/adresse" : "/paiement"} className={cta}>
          Commander
        </Link>
      </BottomAction>
    </div>
  );
}
