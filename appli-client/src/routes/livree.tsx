import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Check, Star } from "lucide-react";
import { useState } from "react";

import { card, cta } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { toast } from "sonner";

export const Route = createFileRoute("/livree")({
  validateSearch: (search: Record<string, unknown>): { id?: string } =>
    typeof search.id === "string" ? { id: search.id } : {},
  head: () => seo("Commande livrée", "Votre commande est arrivée. Bon appétit !"),
  component: DeliveredPage,
});

function DeliveredPage() {
  const [note, setNote] = useState(0);
  const { id } = Route.useSearch();
  const store = useStore();
  const order = id ? store.orders.find((item) => item.id === id) ?? (store.order?.id === id ? store.order : null) : store.order;
  const { addReview, setOrderStatus } = store;
  const navigate = useNavigate();
  const pickup = order?.mode === "retrait";
  return (
    <div className="px-5 pt-8 pb-10 text-center">
      {pickup ? (
        <div className="flex flex-col items-center rounded-3xl bg-secondary px-6 py-16">
          <span className="flex size-20 items-center justify-center rounded-full bg-success text-primary-foreground"><Check className="size-11" strokeWidth={3} /></span>
          <h1 className="mt-6 text-2xl font-extrabold">Commande prête à retirer</h1>
          <p className="mt-2 text-center text-sm text-muted-foreground">Présentez votre numéro de commande au restaurant pour récupérer votre repas.</p>
          {order ? <p className="mt-3 font-mono text-sm font-extrabold">{order.id}</p> : null}
        </div>
      ) : (
        <div className="relative">
          <img src={img.delivered} alt="Un livreur remet un sac repas à une cliente" width={1100} height={825} fetchPriority="high" className="aspect-[4/3] w-full rounded-3xl object-cover" />
          <span className="absolute -bottom-7 left-1/2 flex size-14 -translate-x-1/2 items-center justify-center rounded-full border-4 border-background bg-success text-primary-foreground"><Check className="size-7" strokeWidth={3} /></span>
        </div>
      )}
      {!pickup ? <><h1 className="mt-10 text-2xl font-extrabold">Commande livrée !</h1><p className="mt-1 text-muted-foreground">Bon appétit !</p></> : null}

      <div className={cn(card, "mt-6 p-4")}>
        <div className="font-bold">{pickup ? "Évaluez votre retrait" : "Évaluez votre livraison"}</div>
        <div className="mt-3 flex justify-center gap-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${n} étoile${n > 1 ? "s" : ""}`}
              aria-pressed={note === n}
              onClick={() => setNote(n)}
            >
              <Star className={cn("size-8", n <= note ? "fill-gold text-gold" : "text-muted-foreground")} />
            </button>
          ))}
        </div>
      </div>

      <button type="button" onClick={() => {
        if (order) {
          setOrderStatus(order.id, "delivered");
          addReview({ target: pickup ? "Retrait de commande" : "Livraison de commande", rating: note, comment: "" });
        }
        toast.success(note ? "Merci pour votre avis !" : "Merci d’avoir utilisé SIKA.");
        void navigate({ to: "/" });
      }} className={cn(cta, "mt-6")} disabled={!note}>
        Envoyer mon avis et terminer
      </button>
      <Link to="/avis" search={{ target: pickup ? "Retrait de commande" : "Livraison de commande" }} className="mt-3 inline-block text-sm font-bold text-primary">Ajouter un commentaire détaillé</Link>
    </div>
  );
}
