import { createFileRoute, Link } from "@tanstack/react-router";
import type { ComponentType } from "react";
import {
  BedDouble,
  Bus,
  CarFront,
  CarTaxiFront,
  Disc3,
  Martini,
  Palmtree,
  Percent,
  Plane,
  QrCode,
  Ticket,
  TrainFront,
  Utensils,
} from "lucide-react";

import { IconTile, ServiceBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/plus")({
  head: () => seo(
    "Plus",
    "Retrouvez toutes les applications et tous les services SIKA : sorties, restaurants, transports, voyages, hôtels et véhicules.",
  ),
  component: MorePage,
});

function ServiceTile({
  icon,
  tone,
  label,
}: {
  icon: ComponentType<{ className?: string }>;
  tone: "primary" | "orange" | "violet" | "sky" | "success" | "muted";
  label: string;
}) {
  return (
    <span className="flex min-h-[92px] flex-col items-center gap-1.5 text-center text-xs font-bold leading-tight">
      <IconTile icon={icon} tone={tone} />
      <span className="max-w-[112px]">{label}</span>
    </span>
  );
}

function MorePage() {
  return (
    <WithNav>
      <ServiceBar title="Plus" />
      <div className="space-y-7 px-4 pt-3 pb-8">
        <div>
          <h2 className="text-sm font-extrabold">Tous les services SIKA</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Toutes vos applications et expériences au même endroit.
          </p>
        </div>

        <section>
          <h2 className="mb-3 text-base font-extrabold">Sortir, manger et se divertir</h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-3">
            <Link to="/billets"><ServiceTile icon={Ticket} tone="primary" label="Événements & billets" /></Link>
            <Link to="/restos"><ServiceTile icon={Utensils} tone="orange" label="Restaurants" /></Link>
            <Link to="/lounge"><ServiceTile icon={Martini} tone="violet" label="Lounges & bars" /></Link>
            <Link to="/boite-de-nuit"><ServiceTile icon={Disc3} tone="violet" label="Boîtes de nuit" /></Link>
            <Link to="/offres"><ServiceTile icon={Percent} tone="orange" label="Bonnes affaires & promotions" /></Link>
            <Link to="/scan"><ServiceTile icon={QrCode} tone="muted" label="Scanner un QR code" /></Link>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-base font-extrabold">Transports</h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-3">
            <Link to="/transports" search={{ kind: "bus" }}><ServiceTile icon={Bus} tone="sky" label="Bus" /></Link>
            <Link to="/transports" search={{ kind: "train" }}><ServiceTile icon={TrainFront} tone="primary" label="Train" /></Link>
            <Link to="/transports" search={{ kind: "taxi" }}><ServiceTile icon={CarTaxiFront} tone="orange" label="Taxi & VTC" /></Link>
            <Link to="/reservation-vehicule"><ServiceTile icon={CarFront} tone="success" label="Réserver un véhicule" /></Link>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-base font-extrabold">Voyages et hébergements</h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-3">
            <Link to="/voyages" search={{ kind: "flight" }}><ServiceTile icon={Plane} tone="sky" label="Vols" /></Link>
            <Link to="/voyages" search={{ kind: "hotel" }}><ServiceTile icon={BedDouble} tone="orange" label="Hôtels" /></Link>
            <Link to="/voyages" search={{ kind: "stay" }}><ServiceTile icon={Palmtree} tone="success" label="Séjours" /></Link>
          </div>
        </section>
      </div>
    </WithNav>
  );
}
