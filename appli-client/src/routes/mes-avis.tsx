import { createFileRoute, Link } from "@tanstack/react-router";
import { MessageSquareText, Star } from "lucide-react";

import { TopBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/mes-avis")({
  head: () => seo("Mes avis", "Retrouvez les avis que vous avez envoyés sur SIKA."),
  component: MyReviewsPage,
});

function MyReviewsPage() {
  const reviews = useStore().reviews;
  return (
    <WithNav>
      <TopBar title="Mes avis" />
      {reviews.length === 0 ? (
        <div className="px-8 py-16 text-center">
          <MessageSquareText className="mx-auto size-11 text-muted-foreground" />
          <h2 className="mt-4 font-extrabold">Aucun avis envoyé</h2>
          <p className="mt-1 text-sm text-muted-foreground">Après une commande ou une réservation, partagez votre expérience avec la communauté SIKA.</p>
          <Link to="/commandes" className="mt-5 inline-flex rounded-full bg-primary px-5 py-3 text-sm font-bold text-primary-foreground">Voir mes commandes</Link>
        </div>
      ) : (
        <ul className="space-y-3 px-4 pt-3">
          {reviews.map((review) => (
            <li key={review.id} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
              <div className="flex items-center justify-between gap-2"><div className="font-extrabold">{review.target}</div><span className="flex items-center gap-1 text-sm font-bold text-primary">{review.rating}/5 <Star className="size-4 fill-gold text-gold" /></span></div>
              {review.comment ? <p className="mt-2 text-sm text-muted-foreground">{review.comment}</p> : <p className="mt-2 text-xs text-muted-foreground">Aucun commentaire ajouté.</p>}
              <div className="mt-3 text-[10px] text-muted-foreground">{new Date(review.createdAt).toLocaleDateString("fr-FR", { dateStyle: "medium", timeZone: "UTC" })}</div>
            </li>
          ))}
        </ul>
      )}
    </WithNav>
  );
}
