import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CheckCircle2, Lock, Smartphone, Ticket } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, EmptyState, Radio, TopBar } from "@/components/sika";
import { PaymentMethodLogo } from "@/components/payment-method-logo";
import { getEvent, paymentMethods } from "@/lib/data";
import { formatFcfa, subtotal } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

type Selection = { id: string; qty: number };

export const Route = createFileRoute("/achat-billets")({
  validateSearch: (search: Record<string, unknown>): { eventId?: string; selection?: string } => ({
    ...(typeof search.eventId === "string" ? { eventId: search.eventId } : {}),
    ...(typeof search.selection === "string" ? { selection: search.selection } : {}),
  }),
  head: () => seo("Acheter des billets", "Identification, paiement et émission des billets SIKA."),
  component: TicketCheckoutPage,
});

function TicketCheckoutPage() {
  const { eventId, selection: rawSelection } = Route.useSearch();
  const event = eventId ? getEvent(eventId) : undefined;
  const { addTickets, customerPhone, set } = useStore();
  const navigate = useNavigate();
  const [phone, setPhone] = useState(customerPhone);
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [payment, setPayment] = useState<(typeof paymentMethods)[number]["id"]>("mtn");
  const [accepted, setAccepted] = useState(false);

  const selection = useMemo(() => {
    if (!event || !rawSelection) return [];
    try {
      const value = JSON.parse(rawSelection) as Selection[];
      if (!Array.isArray(value)) return [];
      return value.flatMap((item) => {
        const type = event.tickets.find((ticket) => ticket.id === item.id);
        const qty = Math.max(0, Math.min(8, Math.floor(Number(item.qty) || 0)));
        return type && qty > 0 ? [{ ...type, qty }] : [];
      });
    } catch {
      return [];
    }
  }, [event, rawSelection]);

  if (!event || selection.length === 0) {
    return <EmptyState title="Aucun billet sélectionné" text="Choisissez d’abord un événement et une catégorie de billet." />;
  }

  const total = subtotal(selection.map((ticket) => ({ price: ticket.price, qty: ticket.qty })));
  const method = paymentMethods.find((item) => item.id === payment) ?? paymentMethods[0];

  return (
    <div className="pb-28">
      <TopBar title="Finaliser l’achat" subtitle={event.title} />
      <div className="px-4 pt-2">
        <ol className="mb-5 grid grid-cols-3 gap-2 text-center text-xs font-bold">
          {["Téléphone", "Vérification", "Paiement"].map((label, index) => (
            <li key={label} className={cn("rounded-full px-2 py-2", step >= index + 1 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
              {index + 1}. {label}
            </li>
          ))}
        </ol>

        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
          <div className="flex items-start gap-3">
            <Ticket className="mt-1 size-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <h2 className="font-extrabold">{event.title}</h2>
              {selection.map((ticket) => (
                <div key={ticket.id} className="mt-2 flex justify-between gap-2 text-sm">
                  <span>{ticket.name} × {ticket.qty}</span>
                  <span className="font-bold">{formatFcfa(ticket.price * ticket.qty)}</span>
                </div>
              ))}
              <div className="mt-3 flex justify-between border-t border-border pt-3 font-extrabold">
                <span>Total</span><span className="text-primary">{formatFcfa(total)}</span>
              </div>
            </div>
          </div>
        </div>

        {step === 1 ? (
          <section className="mt-6 space-y-3">
            <h2 className="text-lg font-extrabold">Quel est votre numéro de téléphone ?</h2>
            <p className="text-sm text-muted-foreground">Il servira à retrouver vos billets et à sécuriser votre achat.</p>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">Téléphone</span>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3">
                <Smartphone className="size-5 text-muted-foreground" />
                <span className="text-sm font-bold">+242</span>
                <input value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^0-9]/g, "").slice(0, 9))} inputMode="numeric" type="tel" placeholder="06 000 00 00" className="min-w-0 flex-1 bg-transparent outline-hidden" />
              </div>
            </label>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="mt-6 space-y-3">
            <h2 className="text-lg font-extrabold">Vérifiez votre numéro</h2>
            <p className="text-sm text-muted-foreground">Un code de vérification a été demandé pour le +242 {phone}.</p>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">Code à 4 chiffres</span>
              <input value={otp} onChange={(event) => setOtp(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="••••" className="w-full rounded-xl border border-border bg-card px-4 py-3 text-center text-2xl font-extrabold tracking-[0.5em] outline-hidden" />
            </label>
            <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-secondary-foreground">Mode démonstration : utilisez le code <strong>1234</strong>. Aucun SMS réel n’est envoyé.</p>
          </section>
        ) : null}

        {step === 3 ? (
          <section className="mt-6 space-y-3">
            <h2 className="text-lg font-extrabold">Choisissez votre moyen de paiement</h2>
            <p className="text-sm text-muted-foreground">Sélectionnez le moyen que vous souhaitez utiliser dans le parcours de démonstration.</p>
            <div className="space-y-2">
              {paymentMethods.map((item) => (
                <button key={item.id} type="button" role="radio" aria-checked={payment === item.id} onClick={() => setPayment(item.id)} className={cn("flex w-full items-center justify-between rounded-2xl border bg-card p-3 text-left", payment === item.id ? "border-primary" : "border-border/60")}>
                  <span className="flex min-w-0 flex-1 items-center gap-3"><PaymentMethodLogo provider={item.id} className="size-11" /><span><span className="block font-bold">{item.name}</span>{item.sub ? <span className="text-xs text-muted-foreground">{item.sub}</span> : null}</span></span>
                  <Radio checked={payment === item.id} />
                </button>
              ))}
            </div>
            <label className="flex items-start gap-2 rounded-xl bg-muted p-3 text-xs">
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5" />
              <span>Je confirme les catégories et quantités sélectionnées. Le paiement réel sera activé après connexion du prestataire Mobile Money.</span>
            </label>
          </section>
        ) : null}
      </div>

      <BottomAction>
        {step === 1 ? (
          <button type="button" disabled={phone.length < 8} className={cta} onClick={() => { set({ customerPhone: phone }); setStep(2); }}>
            Recevoir un code
          </button>
        ) : null}
        {step === 2 ? (
          <button type="button" disabled={otp.length !== 4} className={cta} onClick={() => { if (otp !== "1234") { toast.error("Code incorrect. Essayez 1234 en mode démo."); return; } setStep(3); }}>
            Vérifier le numéro
          </button>
        ) : null}
        {step === 3 ? (
          <button type="button" disabled={!accepted} className={cta} onClick={() => { set({ customerPhone: phone, payment }); addTickets(selection.map((ticket) => ({ id: ticket.id, eventId: event.id, name: ticket.name, qty: ticket.qty })), phone); toast.success("Billets émis en mode démonstration"); void navigate({ to: "/achat-termine", search: { count: selection.reduce((sum, ticket) => sum + ticket.qty, 0), payment: method.label } }); }}>
            <Lock className="size-5" /> Simuler le paiement · {formatFcfa(total)}
          </button>
        ) : null}
      </BottomAction>
    </div>
  );
}
