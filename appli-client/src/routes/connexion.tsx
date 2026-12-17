import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { LockKeyhole, Smartphone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, FloatingBack, Logo } from "@/components/sika";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/connexion")({
  head: () => ({ meta: [{ title: "Connexion | SIKA" }] }),
  component: SignInPage,
});

function SignInPage() {
  const { customerPhone, set } = useStore();
  const [phone, setPhone] = useState(customerPhone);
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const navigate = useNavigate();

  return (
    <div className="min-h-screen pb-28">
      <div className="relative isolate overflow-hidden bg-brand px-5 pt-5 pb-10 text-brand-foreground">
        <FloatingBack />
        <div className="mt-10"><Logo tagline="Votre quotidien, en un seul endroit" /></div>
        <h1 className="mt-8 text-3xl font-extrabold">Bienvenue sur SIKA</h1>
        <p className="mt-2 text-sm text-brand-foreground/80">Connectez-vous avec votre numéro de téléphone pour retrouver vos billets, commandes et réservations sur vos appareils.</p>
      </div>
      <div className="px-5 pt-6">
        <div className="flex items-center gap-2 rounded-full bg-muted p-1 text-center text-xs font-bold">
          <span className="flex-1 rounded-full bg-card px-2 py-2 text-primary">1. Téléphone</span><span className={step === "otp" ? "flex-1 rounded-full bg-card px-2 py-2 text-primary" : "flex-1 px-2 py-2 text-muted-foreground"}>2. Vérification</span>
        </div>
        {step === "phone" ? (
          <section className="mt-6 space-y-3">
            <h2 className="text-lg font-extrabold">Quel est votre numéro ?</h2>
            <label className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3"><Smartphone className="size-5 text-primary" /><span className="text-sm font-bold">+242</span><input type="tel" inputMode="numeric" value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^0-9]/g, "").slice(0, 9))} placeholder="06 000 00 00" className="min-w-0 flex-1 bg-transparent outline-hidden" /></label>
            <p className="text-xs text-muted-foreground">Nous utiliserons ce numéro pour retrouver vos achats et réservations.</p>
          </section>
        ) : (
          <section className="mt-6 space-y-3">
            <h2 className="text-lg font-extrabold">Confirmez votre numéro</h2>
            <p className="text-sm text-muted-foreground">Saisissez le code de vérification envoyé au +242 {phone}.</p>
            <input value={otp} onChange={(event) => setOtp(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))} maxLength={4} inputMode="numeric" placeholder="••••" className="w-full rounded-xl border border-border bg-card px-3 py-4 text-center text-2xl font-extrabold tracking-[0.5em] outline-hidden" />
            <p className="rounded-xl bg-secondary p-3 text-xs text-secondary-foreground">Mode démonstration : code <strong>1234</strong>. Aucun SMS n’est envoyé.</p>
          </section>
        )}
      </div>
      <BottomAction>
        {step === "phone" ? <button type="button" disabled={phone.length < 8} className={cta} onClick={() => setStep("otp")}>Recevoir un code</button> : <button type="button" disabled={otp.length !== 4} className={cta} onClick={() => { if (otp !== "1234") { toast.error("Code incorrect. Essayez 1234 en mode démo."); return; } set({ customerPhone: phone }); toast.success("Numéro vérifié en mode démo."); void navigate({ to: "/moi" }); }}><LockKeyhole className="size-5" /> Confirmer et continuer</button>}
      </BottomAction>
    </div>
  );
}
