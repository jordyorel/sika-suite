import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CalendarDays, Lock, Smartphone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, Radio, TopBar } from "@/components/sika";
import { PaymentMethodLogo } from "@/components/payment-method-logo";
import { paymentMethods } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

type BookingKind = "bus" | "train" | "taxi" | "flight" | "hotel" | "stay";

export const Route = createFileRoute("/reservation-trajet")({
  validateSearch: (search: Record<string, unknown>): { kind?: BookingKind; title?: string; detail?: string; price?: string; date?: string } => ({
    ...(typeof search.kind === "string" && ["bus", "train", "taxi", "flight", "hotel", "stay"].includes(search.kind) ? { kind: search.kind as BookingKind } : {}),
    ...(typeof search.title === "string" ? { title: search.title } : {}),
    ...(typeof search.detail === "string" ? { detail: search.detail } : {}),
    ...(typeof search.price === "string" ? { price: search.price } : {}),
    ...(typeof search.date === "string" ? { date: search.date } : {}),
  }),
  head: () => seo("Finaliser la réservation", "Coordonnées et confirmation de votre demande de réservation."),
  component: TripReservationPage,
});

function TripReservationPage() {
  const search = Route.useSearch();
  const kind = search.kind ?? "bus";
  const title = search.title ?? "Trajet SIKA";
  const detail = search.detail ?? "Itinéraire à confirmer";
  const price = Math.max(0, Number(search.price) || 0);
  const date = search.date ?? new Date().toISOString().slice(0, 10);
  const { addTripBooking, customerPhone } = useStore();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(customerPhone);
  const [payment, setPayment] = useState<(typeof paymentMethods)[number]["id"]>("mtn");
  const [accepted, setAccepted] = useState(false);
  const selectedPayment = paymentMethods.find((item) => item.id === payment) ?? paymentMethods[0];

  const submit = () => {
    if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 8) {
      toast.error("Renseignez votre nom et un numéro valide.");
      return;
    }
    if (!accepted) {
      toast.error("Veuillez confirmer les détails de la réservation.");
      return;
    }
    addTripBooking({ kind, title, detail, date, price, name: name.trim(), phone: phone.replace(/\D/g, ""), payment: selectedPayment.label });
    toast.success("Demande enregistrée en mode démonstration.");
    void navigate({ to: "/reservation-envoyee", search: { type: "voyage" } });
  };

  return (
    <div className="pb-28">
      <TopBar title="Confirmer la réservation" />
      <div className="px-4 pt-3">
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <div className="text-xs font-bold uppercase tracking-wider text-primary">{kind === "bus" ? "Autocar" : kind === "train" ? "Train" : kind === "taxi" ? "Taxi / VTC" : kind === "flight" ? "Vol" : kind === "hotel" ? "Hôtel" : "Séjour"}</div>
          <h1 className="mt-1 text-xl font-extrabold">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{detail}</p>
          <p className="mt-2 flex items-center gap-2 text-sm"><CalendarDays className="size-4 text-primary" /> {date}</p>
          <div className="mt-3 border-t border-border pt-3 text-lg font-extrabold">Prix indicatif : <span className="text-primary">{formatFcfa(price)}</span></div>
        </div>

        <h2 className="mt-6 font-extrabold">Informations du voyageur</h2>
        <div className="mt-3 space-y-3">
          <label className="block"><span className="mb-1 block text-sm font-semibold">Nom et prénom</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nom du voyageur" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" /></label>
          <label className="block"><span className="mb-1 block text-sm font-semibold">Téléphone</span><input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" placeholder="+242 06 000 00 00" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" /></label>
        </div>

        <h2 className="mt-6 font-extrabold">Moyen de paiement souhaité</h2>
        <div className="mt-3 space-y-2">
          {paymentMethods.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={payment === item.id} onClick={() => setPayment(item.id)} className={cn("flex w-full items-center justify-between rounded-xl border bg-card p-3 text-left", payment === item.id ? "border-primary" : "border-border/60")}>
              <span className="flex items-center gap-3"><PaymentMethodLogo provider={item.id} className="size-11" /><span><span className="block text-sm font-bold">{item.name}</span>{item.sub ? <span className="text-xs text-muted-foreground">{item.sub}</span> : null}</span></span>
              <Radio checked={payment === item.id} />
            </button>
          ))}
        </div>
        <label className="mt-4 flex items-start gap-2 rounded-xl bg-muted p-3 text-xs"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5" /><span>J’accepte cette demande de réservation et comprends que le prix et la disponibilité seront confirmés par le transporteur ou l’établissement.</span></label>
        <p className="mt-3 text-xs text-muted-foreground">Prototype : cette étape enregistre une demande locale. Aucun billet ni paiement réel n’est émis tant que les partenaires et prestataires de paiement ne sont pas connectés.</p>
      </div>
      <BottomAction><button type="button" className={cta} onClick={submit}><Lock className="size-5" /> Envoyer la demande · {formatFcfa(price)}</button></BottomAction>
    </div>
  );
}
