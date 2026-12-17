import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Martini, QrCode, ShieldCheck, Ticket, Utensils } from "lucide-react";
import { useEffect, useState } from "react";

import { FloatingBack, IconTile, LogoMark } from "@/components/sika";
import { restaurant } from "@/lib/data";
import { seo } from "@/lib/seo";
import { QrCameraScanner } from "@/components/qr-camera-scanner";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/scan")({
  validateSearch: (search: Record<string, unknown>): { code?: string } =>
    typeof search.code === "string" ? { code: search.code } : {},
  head: () => seo("Scanner un QR code", "Ouvrez directement la page de l’établissement à partir de son code SIKA."),
  component: ScanPage,
});

const examples = [
  { code: "SIKA-RESTO-LEPALAIS", title: "Restaurant", text: "Menu et commande sur place", icon: Utensils, tone: "orange" as const },
  { code: "SIKA-LOUNGE-242", title: "Lounge", text: "Carte et réservation", icon: Martini, tone: "violet" as const },
  { code: "SIKA-CLUB-ELEGANCE", title: "Boîte de nuit", text: "Soirée et réservation", icon: Ticket, tone: "sky" as const },
];

function ScanPage() {
  const { code: initialCode } = Route.useSearch();
  const { set } = useStore();
  const navigate = useNavigate();
  const [code, setCode] = useState(initialCode ?? "");
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialCode) setCode(initialCode);
  }, [initialCode]);

  const openCode = (value: string) => {
    const normalized = value.trim().toUpperCase();
    setError("");
    if (normalized === "SIKA-RESTO-LEPALAIS") {
      set({ mode: "surplace", orderSource: "qr" });
      void navigate({ to: "/restaurant/$id", params: { id: restaurant.id }, search: { source: "qr" } });
      return;
    }
    if (normalized === "SIKA-LOUNGE-242") {
      void navigate({ to: "/lounge" });
      return;
    }
    if (normalized === "SIKA-CLUB-ELEGANCE") {
      void navigate({ to: "/boite-de-nuit" });
      return;
    }
    if (normalized === "SIKA-EVENT-GRAND-CONCERT") {
      void navigate({ to: "/evenement/$id", params: { id: "grand-concert" } });
      return;
    }
    setError("Code SIKA non reconnu. Vérifiez le code ou réessayez.");
  };

  return (
    <div className="pb-10">
      <div className="relative isolate overflow-hidden bg-brand px-5 pt-4 pb-8 text-brand-foreground">
        <img src={restaurant.image} alt="" width={1100} height={619} fetchPriority="high" className="absolute inset-0 -z-10 size-full object-cover opacity-35" />
        <FloatingBack />
        <div className="mx-auto mt-4 w-full max-w-xs rounded-2xl bg-card p-5 text-center text-foreground shadow-card">
          <div className="flex items-center justify-center gap-1.5 text-xl font-extrabold italic"><LogoMark className="h-6 w-5 fill-orange" /> SIKA</div>
          <p className="mt-2 text-sm font-bold">Scannez le QR code de l’établissement pour accéder directement à sa page.</p>
          <div className="relative mx-auto mt-3 flex size-28 items-center justify-center"><QrCode className="size-24" strokeWidth={1.25} /><span className="absolute inset-0 rounded-xl border-4 border-primary/70" /></div>
          <div className="mt-2 text-xs text-muted-foreground">La caméra sera activée avec le module de scan connecté.</div>
        </div>
      </div>

      <div className="px-4 pt-6">
        <h1 className="text-xl font-extrabold">Accéder à un établissement</h1>
        <p className="mt-1 text-sm text-muted-foreground">Scannez le QR code pour ouvrir directement l’établissement ou saisissez sa référence.</p>
        <div className="mt-3"><QrCameraScanner onDetected={openCode} /></div>
        <div className="mt-3 flex gap-2">
          <input value={code} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") openCode(code); }} placeholder="Ex. SIKA-RESTO-LEPALAIS" className="min-w-0 flex-1 rounded-xl border border-border bg-card px-3 py-3 text-sm outline-hidden" />
          <button type="button" onClick={() => openCode(code)} disabled={!code.trim()} className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40" aria-label="Ouvrir le code"><ArrowRight className="size-5" /></button>
        </div>
        {error ? <p role="alert" className="mt-2 text-sm font-semibold text-destructive">{error}</p> : null}

        <h2 className="mt-7 font-extrabold">Codes de démonstration</h2>
        <div className="mt-3 space-y-2">
          {examples.map((item) => (
            <button key={item.code} type="button" onClick={() => { setCode(item.code); openCode(item.code); }} className="flex w-full items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 text-left shadow-card">
              <IconTile icon={item.icon} tone={item.tone} className="size-11" />
              <span className="min-w-0 flex-1"><span className="block font-bold">{item.title}</span><span className="block text-xs text-muted-foreground">{item.text}</span><span className="mt-1 block break-all font-mono text-[10px] text-primary">{item.code}</span></span>
              <ArrowRight className="size-4" />
            </button>
          ))}
          <button type="button" onClick={() => void navigate({ to: "/evenement/$id", params: { id: "grand-concert" } })} className="flex w-full items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 text-left shadow-card">
            <IconTile icon={Ticket} tone="sky" className="size-11" /><span className="flex-1"><span className="block font-bold">Événement</span><span className="block text-xs text-muted-foreground">Grand Concert à Brazzaville</span><span className="mt-1 block font-mono text-[10px] text-primary">SIKA-EVENT-GRAND-CONCERT</span></span><ArrowRight className="size-4" />
          </button>
        </div>
        <div className="mt-7 border-t border-border pt-4">
          <button type="button" onClick={() => void navigate({ to: "/validation-billets" })} className="flex w-full items-center gap-3 rounded-xl bg-violet/10 p-3 text-left text-sm font-bold text-violet"><ShieldCheck className="size-5" /> Accès équipe : validation des billets</button>
        </div>
      </div>
    </div>
  );
}
