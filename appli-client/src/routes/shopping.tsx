import { createFileRoute } from "@tanstack/react-router";
import {
  Headphones,
  Heart,
  House,
  LayoutGrid,
  Search,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

import { IconTile, ServiceBar, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/shopping")({
  head: () => seo("Shopping", "Boutiques, offres et livraison : électronique, mode, maison et plus."),
  component: ShoppingPage,
});

const kinds = [
  { label: "Électronique", icon: Headphones, tone: "primary" },
  { label: "Mode", icon: Shirt, tone: "orange" },
  { label: "Maison", icon: House, tone: "orange" },
  { label: "Beauté", icon: Sparkles, tone: "primary" },
  { label: "Supermarché", icon: ShoppingBasket, tone: "orange" },
  { label: "Plus", icon: LayoutGrid, tone: "muted" },
] as const;

const products = [
  { name: "Casque sans fil", image: img.headphones },
  { name: "Montre connectée", image: img.watch },
];

function ShoppingPage() {
  return (
    <WithNav>
      <ServiceBar title="Shopping" />
      <div className="px-4">
        <label className="flex h-11 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-card">
          <Search className="size-4 shrink-0" />
          <input
            type="search"
            aria-label="Rechercher un produit"
            placeholder="Rechercher un produit..."
            className="min-w-0 flex-1 bg-transparent text-sm outline-hidden"
          />
        </label>

        <div className="mt-4 grid grid-cols-3 gap-x-3 gap-y-4">
          {kinds.map((k) => (
            <div key={k.label} className="flex flex-col items-center gap-1.5 text-sm font-bold">
              <IconTile icon={k.icon} tone={k.tone} />
              {k.label}
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between overflow-hidden rounded-2xl bg-linear-to-r from-primary to-orange p-5 text-primary-foreground shadow-card">
          <div>
            <div className="text-xl font-extrabold">Soldes SIKA</div>
            <div className="text-sm font-medium">Jusqu'à -50 %</div>
          </div>
          <ShoppingBag className="size-14" />
        </div>

        <h2 className="mt-5 text-lg font-bold">Produits populaires</h2>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {products.map((p) => (
            <div
              key={p.name}
              className="relative overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card"
            >
              <img
                src={p.image}
                alt={p.name}
                loading="lazy"
                width={512}
                height={512}
                className="aspect-square w-full object-cover"
              />
              <button
                type="button"
                aria-label={`Ajouter ${p.name} aux favoris`}
                onClick={() => toast("Ajouté aux favoris")}
                className="absolute top-2 right-2 flex size-8 items-center justify-center rounded-full bg-card/90"
              >
                <Heart className="size-4" />
              </button>
              <div className="p-2 text-sm font-bold">{p.name}</div>
            </div>
          ))}
        </div>
      </div>
    </WithNav>
  );
}
