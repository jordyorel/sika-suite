import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown, CircleHelp } from "lucide-react";
import { useState } from "react";

import { TopBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/aide")({
  head: () => seo("Aide & support", "Comprendre les commandes, billets et réservations SIKA."),
  component: HelpPage,
});

const faq = [
  { question: "Comment acheter un billet événement ?", answer: "Ouvrez Billets & événements, choisissez un événement et les catégories de billets. Renseignez votre numéro, vérifiez le code de démonstration, puis sélectionnez votre moyen de paiement. Les billets émis apparaissent dans Mes billets." },
  { question: "Comment commander un repas ?", answer: "Choisissez un restaurant ou un plat, ajoutez les articles au panier, sélectionnez livraison ou retrait, renseignez l’adresse si nécessaire, puis choisissez le moyen de paiement." },
  { question: "Comment fonctionne le QR code d’un établissement ?", answer: "Le QR code doit ouvrir directement la page de l’établissement concerné. Vous pouvez y consulter le menu, réserver ou commander selon le service proposé." },
  { question: "Ma réservation est-elle immédiatement confirmée ?", answer: "Non. Une demande de table, de transport ou de voyage reste en attente tant que l’établissement ou le partenaire ne l’a pas confirmée." },
  { question: "Les paiements sont-ils déjà réels ?", answer: "Non. Les paiements affichés dans cette version sont des étapes de démonstration. Les prestataires Mobile Money et carte bancaire devront être intégrés avant tout encaissement réel." },
];

function HelpPage() {
  const [open, setOpen] = useState(0);
  return (
    <WithNav>
      <TopBar title="Aide & support" />
      <div className="px-4 pt-3">
        <div className="rounded-2xl bg-violet/10 p-4">
          <div className="flex items-center gap-2 font-extrabold text-violet"><CircleHelp className="size-5" /> Comment utiliser SIKA</div>
          <p className="mt-1 text-sm text-muted-foreground">Retrouvez les réponses aux principales questions sur les parcours de l’application.</p>
        </div>
        <div className="mt-4 space-y-2">
          {faq.map((item, index) => (
            <section key={item.question} className="overflow-hidden rounded-xl border border-border/60 bg-card">
              <button type="button" aria-expanded={open === index} onClick={() => setOpen(open === index ? -1 : index)} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left font-bold">
                {item.question}<ChevronDown className={cn("size-5 shrink-0 transition-transform", open === index && "rotate-180")} />
              </button>
              {open === index ? <p className="border-t border-border px-4 py-3 text-sm leading-relaxed text-muted-foreground">{item.answer}</p> : null}
            </section>
          ))}
        </div>
      </div>
    </WithNav>
  );
}
