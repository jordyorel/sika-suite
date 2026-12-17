import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Package, ShoppingBag } from "lucide-react";

import { EmptyState, TopBar, WithNav } from "@/components/sika";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/commandes")({
  head: () => seo("Mes commandes", "Consultez vos commandes et leur avancement sur SIKA."),
  component: OrdersPage,
});

const labels = {
  pending: "En attente du restaurant",
  accepted: "Acceptée",
  preparing: "En préparation",
  in_delivery: "En livraison",
  delivered: "Livrée",
  cancelled: "Annulée",
} as const;

function OrdersPage() {
  const { orders, order } = useStore();
  const history = orders.length ? orders : order ? [order] : [];
  return (
    <WithNav>
      <TopBar title="Mes commandes" />
      {history.length === 0 ? (
        <EmptyState title="Aucune commande pour le moment" text="Vos commandes de restaurant apparaîtront ici après votre premier achat." />
      ) : (
        <div className="space-y-3 px-4 pt-3">
          {history.map((item) => (
            <Link key={item.id} to="/commande/$id" params={{ id: item.id }} className="block rounded-2xl border border-border/60 bg-card p-4 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2"><ShoppingBag className="size-5 shrink-0 text-primary" /><span className="truncate font-extrabold">{item.id}</span></div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold", item.status === "delivered" ? "bg-success/15 text-success" : item.status === "cancelled" ? "bg-destructive/10 text-destructive" : "bg-gold/20 text-gold-foreground")}>{labels[item.status]}</span>
              </div>
              <div className="mt-2 text-sm text-muted-foreground">{new Date(item.createdAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}</div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-sm">{item.lines.reduce((sum, line) => sum + line.qty, 0)} article(s) · {item.mode === "livraison" ? "Livraison" : item.mode === "retrait" ? (item.source === "qr" ? "À emporter" : "Retrait sur place") : "Sur place"}</span>
                <span className="font-extrabold text-primary">{formatFcfa(item.total)}</span>
              </div>
              <div className="mt-2 flex items-center justify-end gap-1 text-xs font-bold text-primary">Voir le détail <ChevronRight className="size-4" /></div>
            </Link>
          ))}
        </div>
      )}
    </WithNav>
  );
}
