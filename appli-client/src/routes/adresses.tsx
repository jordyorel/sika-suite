import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Home, MapPin, Plus, Trash2, BriefcaseBusiness } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { cta, EmptyState, TopBar, WithNav } from "@/components/sika";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/adresses")({
  head: () => ({ meta: [{ title: "Mes adresses | SIKA" }] }),
  component: AddressBookPage,
});

function AddressBookPage() {
  const { savedAddresses, address, instructions, customerPhone, addAddress, removeAddress, set } = useStore();
  const [label, setLabel] = useState("Maison");
  const [value, setValue] = useState("");
  const [extra, setExtra] = useState("");
  const [phone, setPhone] = useState(customerPhone);
  const navigate = useNavigate();

  const save = () => {
    if (value.trim().length < 5) { toast.error("Veuillez saisir une adresse complète."); return; }
    addAddress({ label: label.trim() || "Autre", address: value.trim(), instructions: extra.trim(), phone: phone.trim() });
    set({ address: value.trim(), instructions: extra.trim(), customerPhone: phone.trim() });
    setValue("");
    setExtra("");
    toast.success("Adresse enregistrée.");
  };

  return (
    <WithNav>
      <TopBar title="Mes adresses" />
      <div className="px-4 pt-3">
        {savedAddresses.length === 0 ? (
          <div className="mb-5 rounded-2xl bg-secondary p-4 text-sm text-secondary-foreground">
            <MapPin className="mb-2 size-6" />
            Aucune adresse enregistrée. Ajoutez votre domicile, votre bureau ou un autre lieu de livraison.
          </div>
        ) : (
          <ul className="mb-6 space-y-2">
            {savedAddresses.map((item) => (
              <li key={item.id} className="rounded-2xl border border-border/60 bg-card p-3 shadow-card">
                <div className="flex items-start gap-3">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">{item.label.toLowerCase().includes("bureau") ? <BriefcaseBusiness className="size-5" /> : <Home className="size-5" />}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-extrabold">{item.label}</div>
                    <div className="mt-1 text-sm">{item.address}</div>
                    {item.instructions ? <div className="mt-1 text-xs text-muted-foreground">{item.instructions}</div> : null}
                    {item.phone ? <div className="mt-1 text-xs text-muted-foreground">{item.phone}</div> : null}
                    {address === item.address ? <span className="mt-2 inline-block rounded-full bg-success/15 px-2 py-1 text-[10px] font-bold text-success">Adresse actuelle</span> : null}
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="flex-1 rounded-full bg-primary px-3 py-2 text-xs font-bold text-primary-foreground" onClick={() => { set({ address: item.address, instructions: item.instructions, customerPhone: item.phone }); toast.success("Adresse sélectionnée."); void navigate({ to: "/adresse" }); }}>Utiliser cette adresse</button>
                  <button type="button" aria-label="Supprimer l’adresse" onClick={() => removeAddress(item.id)} className="flex size-9 items-center justify-center rounded-full border border-border text-destructive"><Trash2 className="size-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 font-extrabold"><Plus className="size-5 text-primary" /> Ajouter une adresse</div>
          <div className="mt-3 space-y-3">
            <label className="block"><span className="mb-1 block text-xs font-bold">Nom de l’adresse</span><select value={label} onChange={(event) => setLabel(event.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-3 text-sm"><option>Maison</option><option>Bureau</option><option>Famille</option><option>Autre</option></select></label>
            <label className="block"><span className="mb-1 block text-xs font-bold">Adresse complète</span><input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Quartier, avenue, parcelle…" className="w-full rounded-xl border border-border bg-background px-3 py-3 text-sm outline-hidden" /></label>
            <label className="block"><span className="mb-1 block text-xs font-bold">Repère / instructions</span><textarea value={extra} onChange={(event) => setExtra(event.target.value)} rows={2} placeholder="Près de la pharmacie, portail bleu…" className="w-full rounded-xl border border-border bg-background px-3 py-3 text-sm outline-hidden" /></label>
            <label className="block"><span className="mb-1 block text-xs font-bold">Téléphone du destinataire</span><input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" placeholder="+242…" className="w-full rounded-xl border border-border bg-background px-3 py-3 text-sm outline-hidden" /></label>
            <button type="button" className={cta} onClick={save}>Enregistrer l’adresse</button>
          </div>
        </section>
      </div>
    </WithNav>
  );
}
