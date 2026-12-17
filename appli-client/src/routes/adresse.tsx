import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, LocateFixed, MapPin, NotebookPen, Search } from "lucide-react";
import { toast } from "sonner";

import { BottomAction, cta, FauxMap, TopBar } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/adresse")({
  head: () => seo("Adresse de livraison", "Indiquez où livrer votre commande à Brazzaville."),
  component: AddressPage,
});

function AddressPage() {
  const { address, instructions, city, customerPhone, set } = useStore();
  return (
    <div className="pb-28">
      <TopBar title="Adresse de livraison" />
      <div className="px-4">
        <label className="flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-5 shrink-0" />
          <input
            type="search"
            aria-label="Rechercher un lieu ou une adresse"
            placeholder="Rechercher un lieu ou une adresse"
            className="min-w-0 flex-1 bg-transparent text-sm outline-hidden"
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.currentTarget.value.trim()) {
                set({ address: e.currentTarget.value.trim() });
                e.currentTarget.value = "";
              }
            }}
          />
        </label>
      </div>

      <FauxMap className="mt-3 h-64">
        <MapPin className="absolute top-[34%] left-1/2 size-11 -translate-x-1/2 fill-primary text-card" />
        <span className="absolute top-[58%] left-[47%] flex size-7 items-center justify-center rounded-full bg-sky/25">
          <span className="size-3 rounded-full border-2 border-card bg-sky" />
        </span>
        <button
          type="button"
          aria-label="Me localiser"
          onClick={() => {
            if (!navigator.geolocation) {
              toast.error("La géolocalisation n’est pas disponible sur cet appareil.");
              return;
            }
            navigator.geolocation.getCurrentPosition(
              (position) => {
                const coords = position.coords;
                set({ address: `GPS ${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}` });
                toast.success("Position GPS ajoutée. Précisez le quartier ou un repère si nécessaire.");
              },
              () => toast.error("Position non obtenue. Saisissez votre adresse manuellement."),
              { enableHighAccuracy: true, timeout: 10000 },
            );
          }}
          className="absolute right-4 bottom-4 flex size-11 items-center justify-center rounded-full bg-card shadow-card"
        >
          <LocateFixed className="size-5" />
        </button>
      </FauxMap>

      <div className="space-y-4 px-4 pt-5">
        <div>
          <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Adresse de livraison</h2><Link to="/adresses" className="text-xs font-bold text-primary">Carnet d’adresses</Link></div>
          <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
            <MapPin className="size-6 fill-primary text-card" />
            <div className="min-w-0 text-sm">
              <div className="truncate font-semibold">{address}</div>
              <div className="text-muted-foreground">{city}</div>
            </div>
            <ChevronRight className="size-5" />
          </div>
        </div>
        <div>
          <label htmlFor="delivery-phone" className="font-bold">Téléphone du destinataire</label>
          <input id="delivery-phone" type="tel" value={customerPhone} onChange={(event) => set({ customerPhone: event.target.value })} placeholder="+242 06 000 00 00" className="mt-2 w-full rounded-xl border border-border bg-card px-3 py-3 text-sm outline-hidden" />
        </div>
        <div>
          <label htmlFor="instructions" className="font-bold">
            Instructions (optionnel)
          </label>
          <div className="mt-2 flex gap-3 rounded-2xl border border-border/60 bg-card p-3 shadow-card">
            <NotebookPen className="mt-0.5 size-5 shrink-0" />
            <textarea
              id="instructions"
              rows={2}
              value={instructions}
              onChange={(e) => set({ instructions: e.target.value })}
              placeholder="Villa n°12, portail bleu"
              className="min-w-0 flex-1 resize-none bg-transparent text-sm outline-hidden"
            />
          </div>
        </div>
      </div>

      <BottomAction>
        <Link to="/paiement" className={cta}>
          Continuer
        </Link>
      </BottomAction>
    </div>
  );
}
