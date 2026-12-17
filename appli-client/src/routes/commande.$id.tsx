import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, MapPin, PackageCheck, ShoppingBag, RotateCcw, XCircle } from "lucide-react";

import { EmptyState, cta, ctaGhost, TopBar } from "@/components/sika";
import { getDish } from "@/lib/data";
import { formatFcfa, deliveryFee } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/commande/$id")({
  loader: ({ params }) => ({ id: params.id }),
  head: () => seo("Détail de commande", "Récapitulatif et suivi de votre commande SIKA."),
  component: OrderDetailsPage,
});

const labels = {
  pending: "En attente du restaurant",
  accepted: "Acceptée par le restaurant",
  preparing: "En préparation",
  in_delivery: "En livraison",
  delivered: "Livrée",
  cancelled: "Annulée",
} as const;

function OrderDetailsPage() {
  const { id } = Route.useParams();
  const { orders, order, add, setOrderStatus } = useStore();
  const navigate = useNavigate();
  const item = orders.find((candidate) => candidate.id === id) ?? (order?.id === id ? order : null);
  if (!item) return <EmptyState title="Commande introuvable" text="Cette commande n’est pas disponible sur cet appareil." />;

  return (
    <div className="pb-8">
      <TopBar title="Détail de commande" subtitle={item.id} />
      <div className="px-4 pt-2">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-violet">Statut de la commande</div>
          <div className="mt-1 text-lg font-extrabold">{labels[item.status]}</div>
          <p className="mt-1 text-xs text-muted-foreground">Commande créée le {new Date(item.createdAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}.</p>
        </div>

        <h2 className="mt-6 font-extrabold">Articles commandés</h2>
        <ul className="mt-2 divide-y divide-border rounded-2xl border border-border/60 bg-card px-3">
          {item.lines.map((line) => {
            const dish = getDish(line.id);
            return (
              <li key={line.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><div className="font-bold">{dish?.name ?? line.id}</div><div className="text-xs text-muted-foreground">Quantité : {line.qty}</div></div>
                <div className="shrink-0 text-sm font-bold">{dish ? formatFcfa(dish.price * line.qty) : "—"}</div>
              </li>
            );
          })}
        </ul>

        <h2 className="mt-6 font-extrabold">Livraison et retrait</h2>
        <div className="mt-2 rounded-2xl border border-border/60 bg-card p-4">
          <div className="flex items-center gap-2 font-bold"><ShoppingBag className="size-5 text-primary" />{item.mode === "livraison" ? "Livraison à domicile" : item.mode === "retrait" ? (item.source === "qr" ? "À emporter" : "Retrait sur place") : "Sur place"}</div>
          {item.mode === "livraison" ? <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground"><MapPin className="mt-0.5 size-4 shrink-0" />{item.address || "Adresse non renseignée"}</p> : null}
          {item.instructions ? <p className="mt-2 text-sm text-muted-foreground">Instruction : {item.instructions}</p> : null}
          {item.phone ? <p className="mt-2 text-sm text-muted-foreground">Téléphone : {item.phone}</p> : null}
        </div>

        <h2 className="mt-6 font-extrabold">Paiement</h2>
        <div className="mt-2 rounded-2xl border border-border/60 bg-card p-4 text-sm">
          <div className="flex justify-between"><span>Sous-total</span><span className="font-bold">{formatFcfa(item.lines.reduce((sum, line) => sum + (getDish(line.id)?.price ?? 0) * line.qty, 0))}</span></div>
          {item.mode === "livraison" ? <div className="mt-2 flex justify-between"><span>Livraison</span><span className="font-bold">{formatFcfa(deliveryFee(item.mode))}</span></div> : null}
          <div className="mt-3 flex justify-between border-t border-border pt-3 text-base font-extrabold"><span>Total</span><span className="text-primary">{formatFcfa(item.total)}</span></div>
          <p className="mt-2 text-xs text-muted-foreground">
            Moyen sélectionné : {item.payment}. {item.payment.includes("caisse") || item.payment.includes("sur place")
              ? "Le règlement est à effectuer directement auprès du restaurant."
              : "Paiement Mobile Money en mode démonstration, aucun débit réel effectué."}
          </p>
        </div>

        {item.status !== "cancelled" ? <Link to="/suivi" search={{ id: item.id, etape: item.status === "in_delivery" ? "livraison" : item.status === "preparing" || item.status === "accepted" ? "preparation" : "attente" }} className={cn(cta, "mt-6")}><PackageCheck className="size-5" /> Suivre cette commande</Link> : null}
        {item.status !== "cancelled" ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(item.status === "pending" || item.status === "accepted") ? (
              <button type="button" onClick={() => { setOrderStatus(item.id, "cancelled"); }} className="flex items-center justify-center gap-2 rounded-full border border-destructive/30 px-3 py-3 text-xs font-bold text-destructive"><XCircle className="size-4" /> Annuler</button>
            ) : <span />}
            <button type="button" onClick={() => { item.lines.forEach((line) => { for (let index = 0; index < line.qty; index += 1) add(line.id); }); void navigate({ to: "/panier" }); }} className="flex items-center justify-center gap-2 rounded-full border border-border bg-card px-3 py-3 text-xs font-bold"><RotateCcw className="size-4" /> Commander à nouveau</button>
          </div>
        ) : null}
        <Link to="/commandes" className={cn(ctaGhost, "mt-3")}><ChevronLeft className="size-5" /> Retour à mes commandes</Link>
      </div>
    </div>
  );
}
