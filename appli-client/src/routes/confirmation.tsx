import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, Home, LayoutGrid, PackageCheck } from "lucide-react";

import { cta, ctaGhost, EmptyState } from "@/components/sika";
import { restaurant } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/confirmation")({
  head: () => seo("Commande enregistrée", "Récapitulatif de votre commande SIKA."),
  component: ConfirmationPage,
});

function ConfirmationPage() {
  const { order } = useStore();
  if (!order) return <EmptyState title="Aucune commande" text="Vous n’avez pas encore passé de commande." />;

  const rows = [
    ["N° de commande", order.id],
    ...(order.source === "qr" ? [["Établissement", restaurant.name]] : []),
    ["Montant", formatFcfa(order.total)],
    ["Moyen choisi", order.payment],
    ["Mode", order.mode === "livraison" ? "Livraison" : order.mode === "retrait" ? (order.source === "qr" ? "À emporter" : "Retrait sur place") : "Sur place"],
  ];

  return (
    <div className="px-5 pt-14 pb-10 text-center">
      <span className="mx-auto flex size-20 items-center justify-center rounded-full bg-success text-primary-foreground shadow-card"><Check className="size-11" strokeWidth={3} /></span>
      <h1 className="mt-5 text-2xl font-extrabold">Commande enregistrée</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {order.payment.includes("caisse") || order.payment.includes("sur place")
          ? order.mode === "surplace"
            ? "Votre commande a été transmise au restaurant. Réglez directement sur place auprès de l’établissement."
            : "Votre commande a été transmise au restaurant. Réglez à la caisse au moment du retrait."
          : "Le paiement Mobile Money a été simulé. Aucun montant réel n’a été débité."}
      </p>

      <dl className="mt-6 divide-y divide-border rounded-2xl border border-border/60 bg-card px-4 text-left shadow-card">
        {rows.map(([label, value]) => <div key={label} className="flex justify-between gap-3 py-3.5 text-sm"><dt>{label}</dt><dd className="text-right font-bold">{value}</dd></div>)}
      </dl>

      <div className="mt-6 space-y-3">
        {order.mode === "livraison" ? (
          <Link to="/suivi" search={{ etape: "attente" }} className={cta}><PackageCheck className="size-5" /> Suivre ma commande</Link>
        ) : order.mode === "surplace" ? (
          <div className="rounded-2xl bg-violet/10 p-4 text-left">
            <div className="font-extrabold text-violet">Commande sur place</div>
            <p className="mt-1 text-sm text-muted-foreground">La commande est transmise à l’établissement. Elle sera préparée pour votre table. Le règlement se fait directement sur place.</p>
            <Link to="/decouvrir" className={cn(cta, "mt-4 bg-violet")}>Découvrir plus sur SIKA <ArrowRight className="size-5" /></Link>
          </div>
        ) : (
          <Link to="/suivi" search={{ etape: "preparation" }} className={cta}><PackageCheck className="size-5" /> Suivre la préparation</Link>
        )}
        <Link to="/" className={ctaGhost}><Home className="size-5" /> Retour à l’accueil</Link>
      </div>
    </div>
  );
}
