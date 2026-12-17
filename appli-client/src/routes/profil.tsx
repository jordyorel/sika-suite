import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Smartphone, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, TopBar } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/profil")({
  head: () => seo("Mes informations", "Modifiez vos informations de compte SIKA."),
  component: ProfileDetailsPage,
});

function ProfileDetailsPage() {
  const { profileName, profileEmail, customerPhone, updateProfile, set } = useStore();
  const [name, setName] = useState(profileName);
  const [email, setEmail] = useState(profileEmail);
  const [phone, setPhone] = useState(customerPhone);
  const navigate = useNavigate();

  return (
    <div className="pb-28">
      <TopBar title="Mes informations" />
      <div className="px-4 pt-3">
        <div className="flex items-center gap-3 rounded-2xl bg-violet/10 p-4"><UserRound className="size-8 text-violet" /><div><div className="font-extrabold">Profil SIKA</div><p className="text-xs text-muted-foreground">Ces informations servent à vos commandes et réservations.</p></div></div>
        <div className="mt-5 space-y-4">
          <label className="block"><span className="mb-1 block text-sm font-bold">Nom complet</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Votre nom et prénom" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" /></label>
          <label className="block"><span className="mb-1 block text-sm font-bold">Adresse e-mail (facultatif)</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nom@exemple.com" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" /></label>
          <label className="block"><span className="mb-1 flex items-center gap-2 text-sm font-bold"><Smartphone className="size-4" /> Téléphone</span><input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+242 06…" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" /></label>
        </div>
        <Link to="/connexion" className="mt-5 flex items-center justify-between rounded-xl border border-border bg-card p-3 text-sm font-bold"><span>Vérifier ou changer mon numéro</span><ArrowRight className="size-4" /></Link>
        <p className="mt-4 text-xs text-muted-foreground">Prototype : ces informations sont enregistrées sur cet appareil. La synchronisation sur votre compte sera activée avec le backend SIKA.</p>
      </div>
      <BottomAction><button type="button" className={cta} onClick={() => { if (name.trim().length < 2) { toast.error("Veuillez renseigner votre nom."); return; } updateProfile(name.trim(), email.trim()); set({ customerPhone: phone.replace(/\s/g, "") }); toast.success("Profil mis à jour."); void navigate({ to: "/moi" }); }}>Enregistrer</button></BottomAction>
    </div>
  );
}
