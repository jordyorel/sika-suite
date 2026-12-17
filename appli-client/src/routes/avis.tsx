import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Star } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, TopBar } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/avis")({
  validateSearch: (search: Record<string, unknown>): { target?: string } =>
    typeof search.target === "string" ? { target: search.target } : {},
  head: () => seo("Donner un avis", "Partagez votre expérience avec la communauté SIKA."),
  component: ReviewPage,
});

function ReviewPage() {
  const { target = "Votre expérience SIKA" } = Route.useSearch();
  const { addReview } = useStore();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const navigate = useNavigate();

  const submit = () => {
    if (!rating) { toast.error("Choisissez une note avant d’envoyer votre avis."); return; }
    addReview({ target, rating, comment: comment.trim() });
    toast.success("Merci pour votre avis.");
    void navigate({ to: "/moi" });
  };

  return (
    <div className="pb-28">
      <TopBar title="Votre avis" subtitle={target} />
      <div className="px-4 pt-5 text-center">
        <h1 className="text-xl font-extrabold">Comment s’est passée votre expérience ?</h1>
        <p className="mt-2 text-sm text-muted-foreground">Votre retour nous aide à améliorer SIKA et les services proposés.</p>
        <div className="mt-7 flex justify-center gap-3">
          {[1,2,3,4,5].map((value) => (
            <button key={value} type="button" onClick={() => setRating(value)} aria-label={`${value} étoiles`} aria-pressed={rating === value}>
              <Star className={cn("size-10", rating >= value ? "fill-gold text-gold" : "text-muted-foreground")} />
            </button>
          ))}
        </div>
        <div className="mt-2 text-sm font-bold">{rating === 0 ? "Touchez les étoiles pour noter" : ["", "Décevant", "Passable", "Bien", "Très bien", "Excellent"][rating]}</div>
        <label className="mt-7 block text-left"><span className="mb-2 block text-sm font-bold">Un commentaire ? (facultatif)</span><textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={5} placeholder="Racontez-nous ce qui s’est bien passé ou ce que nous pouvons améliorer…" className="w-full resize-none rounded-2xl border border-border bg-card p-3 text-sm outline-hidden" /></label>
        <p className="mt-4 text-left text-xs text-muted-foreground">Prototype local : votre avis est enregistré sur cet appareil. La publication et la modération seront reliées au backend.</p>
      </div>
      <BottomAction><button type="button" className={cta} onClick={submit} disabled={!rating}>Envoyer mon avis</button></BottomAction>
    </div>
  );
}
