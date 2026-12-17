import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, CircleDot, DoorOpen, Gamepad2, Mic2, Trees, Trophy } from "lucide-react";

import { IconTile, ServiceBar, WithNav } from "@/components/sika";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/loisirs")({
  head: () => seo("Loisirs", "Parcs, jeux, sport, karaoké, bowling et escape games à Brazzaville."),
  component: LeisurePage,
});

const kinds = [
  { label: "Parcs", icon: Trees, tone: "success" },
  { label: "Jeux", icon: Gamepad2, tone: "violet" },
  { label: "Sport", icon: Trophy, tone: "orange" },
  { label: "Karaoké", icon: Mic2, tone: "primary" },
  { label: "Bowling", icon: CircleDot, tone: "orange" },
  { label: "Escape", icon: DoorOpen, tone: "success" },
] as const;

function LeisurePage() {
  return (
    <WithNav>
      <ServiceBar title="Loisirs" />
      <div className="px-4">
        <div className="grid grid-cols-3 gap-x-3 gap-y-4">
          {kinds.map((k) => (
            <div key={k.label} className="flex flex-col items-center gap-1.5 text-sm font-bold">
              <IconTile icon={k.icon} tone={k.tone} />
              {k.label}
            </div>
          ))}
        </div>

        <h2 className="mt-6 text-lg font-bold">Activités en vedette</h2>
        <div className="mt-2 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
          <img
            src={img.arcade}
            alt="Salle de jeux éclairée au néon"
            width={1100}
            height={619}
            className="aspect-video w-full object-cover"
          />
          <div className="p-3">
            <div className="font-bold">Game Center Brazzaville</div>
            <div className="text-sm text-muted-foreground">Jeux, VR, e-sport</div>
            <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-sm">
              <span>
                À partir de <span className="font-extrabold text-primary">2 000 FCFA</span>
              </span>
              <ArrowRight className="size-4" />
            </div>
          </div>
        </div>
      </div>
    </WithNav>
  );
}
