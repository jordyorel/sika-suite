import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Smartphone } from "lucide-react";


import { BottomAction, cta, Radio, TopBar } from "@/components/sika";
import { paymentMethods } from "@/lib/data";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/moyens-paiement")({
  head: () => seo("Moyens de paiement", "Gérez votre moyen de paiement préféré sur SIKA."),
  component: PaymentMethodsPage,
});

function PaymentMethodsPage() {
  const { payment, set } = useStore();
  const navigate = useNavigate();
  return (
    <div className="pb-28">
      <TopBar title="Moyens de paiement" />
      <div className="px-4 pt-3">
        <h1 className="text-lg font-extrabold">Votre moyen préféré</h1>
        <p className="mt-1 text-sm text-muted-foreground">Vous pourrez le modifier à chaque achat ou commande.</p>
        <div className="mt-4 space-y-3">
          {paymentMethods.map((method) => (
            <button key={method.id} type="button" role="radio" aria-checked={payment === method.id} onClick={() => set({ payment: method.id })} className={cn("flex w-full items-center justify-between rounded-2xl border bg-card p-4 text-left shadow-card", payment === method.id ? "border-primary" : "border-border/60")}>
              <span className="flex items-center gap-3"><span className="flex size-11 items-center justify-center rounded-xl bg-secondary text-primary"><Smartphone className="size-5" /></span><span><span className="block font-bold">{method.name}</span>{method.sub ? <span className="text-xs text-muted-foreground">{method.sub}</span> : null}</span></span>
              <Radio checked={payment === method.id} />
            </button>
          ))}
        </div>
        <p className="mt-5 rounded-xl bg-muted p-3 text-xs text-muted-foreground">Les paiements MTN Mobile Money et Airtel Money seront activés avec les prestataires de paiement. Aucun débit réel n’est effectué dans cette version.</p>
      </div>
      <BottomAction><button type="button" className={cta} onClick={() => void navigate({ to: "/moi" })}>Enregistrer mon choix</button></BottomAction>
    </div>
  );
}
