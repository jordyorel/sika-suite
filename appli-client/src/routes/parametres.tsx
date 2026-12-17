import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Bell, LogOut, MapPin, Megaphone, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { TopBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/parametres")({
  head: () => seo("Paramètres", "Personnalisez vos préférences SIKA."),
  component: SettingsPage,
});

function SettingsPage() {
  const { preferences, updatePreferences, set } = useStore();
  const navigate = useNavigate();
  const options = [
    { key: "pushNotifications" as const, title: "Notifications", description: "Recevoir les confirmations et mises à jour de commandes.", icon: Bell },
    { key: "promotions" as const, title: "Bons plans et offres", description: "Recevoir les promotions et nouveautés des partenaires.", icon: Megaphone },
    { key: "location" as const, title: "Localisation", description: "Autoriser l’utilisation de votre position pour les lieux à proximité.", icon: MapPin },
  ];
  return (
    <WithNav>
      <TopBar title="Paramètres" />
      <div className="px-4 pt-4">
        <h2 className="font-extrabold">Préférences</h2>
        <div className="mt-3 divide-y divide-border rounded-2xl border border-border/60 bg-card px-4 shadow-card">
          {options.map((item) => (
            <label key={item.key} className="flex items-center gap-3 py-4">
              <item.icon className="size-5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1"><span className="block font-bold">{item.title}</span><span className="block text-xs text-muted-foreground">{item.description}</span></span>
              <input type="checkbox" checked={preferences[item.key]} onChange={(event) => updatePreferences({ [item.key]: event.target.checked })} className="size-5 accent-[var(--primary)]" />
            </label>
          ))}
        </div>
        <div className="mt-6 rounded-2xl bg-secondary p-4">
          <div className="flex items-center gap-2 font-extrabold"><ShieldCheck className="size-5 text-violet" /> Confidentialité et sécurité</div>
          <p className="mt-1 text-sm text-muted-foreground">Vos données de démonstration sont stockées localement sur cet appareil. La gestion des sessions et la synchronisation sécurisée seront activées avec le backend SIKA.</p>
        </div>
        <button type="button" className="mt-6 flex w-full items-center justify-center gap-2 rounded-full border border-destructive/30 px-4 py-3 text-sm font-bold text-destructive" onClick={() => { set({ customerPhone: "", profileName: "", profileEmail: "" }); toast.success("Session locale terminée."); void navigate({ to: "/" }); }}><LogOut className="size-4" /> Déconnecter cet appareil</button>
      </div>
    </WithNav>
  );
}
