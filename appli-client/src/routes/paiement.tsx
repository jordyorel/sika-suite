import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Lock, Smartphone, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, EmptyState, Radio, TopBar } from "@/components/sika";
import { PaymentMethodLogo } from "@/components/payment-method-logo";
import { paymentMethods, type PaymentId } from "@/lib/data";
import { formatFcfa } from "@/lib/pricing";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/paiement")({
  head: () => seo("Paiement", "Choisissez comment régler votre commande SIKA."),
  component: PaymentPage,
});

type PaymentChoice = PaymentId | "counter";
type Step = "method" | "phone" | "otp";

function PaymentPage() {
  const { total, payment, set, placeOrder, lines, customerPhone, orderSource, mode } = useStore();
  const navigate = useNavigate();
  const [phone, setPhone] = useState(customerPhone);
  const [otp, setOtp] = useState("");
  const [choice, setChoice] = useState<PaymentChoice>("mtn");
  const [step, setStep] = useState<Step>("method");

  const qrOrder = orderSource === "qr";
  const dineInQr = qrOrder && mode === "surplace";
  const counterAvailable = qrOrder && mode === "retrait";
  const methods = [
    ...(dineInQr || counterAvailable
      ? [{
          id: "counter" as const,
          name: dineInQr ? "Paiement sur place" : "Paiement à la caisse",
          sub: dineInQr ? "Vous réglez directement au restaurant." : "Vous réglez au comptoir au moment du retrait.",
        }]
      : []),
    ...(dineInQr ? [] : paymentMethods),
  ];

  useEffect(() => {
    setChoice(dineInQr ? "counter" : payment);
  }, [orderSource, mode]);

  if (lines.length === 0) {
    return <EmptyState title="Rien à payer" text="Votre panier est vide pour le moment." />;
  }

  const submitCounterPayment = () => {
    const label = mode === "surplace" ? "Paiement sur place" : "À régler à la caisse lors du retrait";
    placeOrder(label);
    void navigate({ to: "/confirmation" });
  };

  const continueFromMethod = () => {
    if (choice === "counter") {
      submitCounterPayment();
      return;
    }
    set({ payment: choice });
    setStep("phone");
  };

  const verifyAndPay = () => {
    if (otp !== "1234") {
      toast.error("Code incorrect. Essayez 1234 en mode démo.");
      return;
    }
    if (choice === "counter") return;
    const label = paymentMethods.find((method) => method.id === choice)?.label ?? "Mobile Money";
    set({ customerPhone: phone, payment: choice });
    placeOrder(label);
    void navigate({ to: "/confirmation" });
  };

  return (
    <div className="pb-28">
      <TopBar title="Paiement" />
      <div className="px-4">
        <div className="rounded-2xl bg-muted px-4 py-4 text-center">
          <div className="text-sm">Montant de la commande</div>
          <div className="text-3xl font-extrabold text-primary">{formatFcfa(total)}</div>
        </div>

        <div className="mt-5">
          {step === "method" ? (
            <section className="space-y-3">
              <h2 className="text-lg font-extrabold">
                {dineInQr ? "Règlement de votre commande" : "Choisissez votre moyen de paiement"}
              </h2>
              {dineInQr ? (
                <p className="text-sm text-muted-foreground">
                  Votre commande sera préparée pour votre table. Vous réglerez directement auprès du restaurant.
                </p>
              ) : qrOrder ? (
                <p className="text-sm text-muted-foreground">
                  Pour une commande à emporter, vous pouvez payer à la caisse ou par Mobile Money.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Pour une commande passée depuis SIKA, le paiement se fait par MTN Mobile Money ou Airtel Money.
                </p>
              )}

              <div role="radiogroup" aria-label="Moyen de paiement" className="space-y-3">
                {methods.map((method) => {
                  const isSelected = choice === method.id;
                  const provider = method.id === "counter" ? null : paymentMethods.find((item) => item.id === method.id);
                  return (
                    <button
                      key={method.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setChoice(method.id)}
                      className={cn(
                        "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border bg-card p-3 text-left shadow-card",
                        isSelected ? "border-primary bg-accent/40" : "border-border/60",
                      )}
                    >
                      {provider ? (
                        <PaymentMethodLogo provider={provider.id} />
                      ) : (
                        <span className="flex size-14 items-center justify-center rounded-xl bg-secondary text-primary">
                          <Store className="size-7" />
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block font-bold">{method.name}</span>
                        <span className="block text-sm text-muted-foreground">{method.sub}</span>
                      </span>
                      <Radio checked={isSelected} />
                    </button>
                  );
                })}
              </div>

              <p className="rounded-xl bg-secondary p-3 text-xs text-secondary-foreground">
                {choice === "counter"
                  ? "Aucun paiement en ligne : réglez votre commande directement au restaurant."
                  : "Le paiement Mobile Money est en mode démonstration : aucun débit réel n’est effectué pour le moment."}
              </p>
            </section>
          ) : null}

          {step === "phone" ? (
            <section className="space-y-3">
              <h2 className="text-lg font-extrabold">
                Numéro {choice === "mtn" ? "MTN Mobile Money" : "Airtel Money"}
              </h2>
              <p className="text-sm text-muted-foreground">
                Saisissez le numéro associé à votre compte {choice === "mtn" ? "MTN Mobile Money" : "Airtel Money"}.
              </p>
              <label className="block">
                <span className="mb-1 block text-sm font-semibold">Numéro de téléphone</span>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3">
                  <Smartphone className="size-5 text-muted-foreground" />
                  <span className="text-sm font-bold">+242</span>
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value.replace(/[^0-9]/g, "").slice(0, 9))}
                    type="tel"
                    inputMode="numeric"
                    placeholder="06 000 00 00"
                    className="min-w-0 flex-1 bg-transparent outline-hidden"
                  />
                </div>
              </label>
              <button type="button" onClick={() => setStep("method")} className="text-sm font-bold text-primary">
                Changer de moyen de paiement
              </button>
            </section>
          ) : null}

          {step === "otp" ? (
            <section className="space-y-3">
              <h2 className="text-lg font-extrabold">Vérifiez votre numéro</h2>
              <p className="text-sm text-muted-foreground">Saisissez le code envoyé au +242 {phone}.</p>
              <input
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                inputMode="numeric"
                maxLength={4}
                placeholder="••••"
                className="w-full rounded-xl border border-border bg-card px-4 py-3 text-center text-2xl font-extrabold tracking-[0.5em] outline-hidden"
              />
              <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-secondary-foreground">
                Mode démonstration : utilisez le code <strong>1234</strong>. Aucun SMS réel n’est envoyé.
              </p>
            </section>
          ) : null}
        </div>
      </div>

      <BottomAction>
        {step === "method" ? (
          <button type="button" className={cta} onClick={continueFromMethod}>
            {choice === "counter" ? "Confirmer la commande" : "Continuer"}
          </button>
        ) : null}
        {step === "phone" ? (
          <button type="button" disabled={phone.replace(/\D/g, "").length < 8} className={cta} onClick={() => setStep("otp")}>
            Recevoir un code
          </button>
        ) : null}
        {step === "otp" ? (
          <button type="button" disabled={otp.length !== 4} className={cta} onClick={verifyAndPay}>
            <Lock className="size-5" /> Simuler le paiement · {formatFcfa(total)}
          </button>
        ) : null}
      </BottomAction>
    </div>
  );
}
