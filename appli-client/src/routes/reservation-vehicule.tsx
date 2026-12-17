import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CalendarDays, CarFront, MapPin, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BottomAction, cta, TopBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/reservation-vehicule")({
  head: () => seo("Réserver un véhicule", "Envoyez une demande de disponibilité pour réserver un véhicule avec SIKA."),
  component: VehicleReservationPage,
});

const vehicleTypes = [
  "Citadine",
  "Berline",
  "SUV / 4x4",
  "Minibus",
  "Utilitaire",
] as const;

function VehicleReservationPage() {
  const navigate = useNavigate();
  const { addTripBooking, customerPhone } = useStore();
  const [vehicleType, setVehicleType] = useState<(typeof vehicleTypes)[number]>("Berline");
  const [city, setCity] = useState("Brazzaville");
  const [pickup, setPickup] = useState("");
  const [date, setDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [returnDate, setReturnDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
  const [passengers, setPassengers] = useState("1");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(customerPhone);

  const submit = () => {
    if (!city.trim() || !pickup.trim() || name.trim().length < 2 || phone.replace(/\\D/g, "").length < 8) {
      toast.error("Renseignez le lieu, le nom et un numéro de téléphone valide.");
      return;
    }
    if (returnDate < date) {
      toast.error("La date de retour doit être égale ou postérieure à la date de départ.");
      return;
    }

    addTripBooking({
      kind: "vehicle",
      title: `Réservation de véhicule · ${vehicleType}`,
      detail: `${city} · Prise en charge : ${pickup} · ${date} au ${returnDate} · ${passengers} passager(s)`,
      date,
      price: 0,
      name: name.trim(),
      phone: phone.replace(/\\D/g, ""),
      payment: "À confirmer avec le partenaire",
    });
    void navigate({ to: "/reservation-envoyee", search: { type: "vehicule" } });
  };

  return (
    <WithNav>
      <TopBar title="Réserver un véhicule" />
      <div className="space-y-5 px-4 pt-3 pb-28">
        <div className="rounded-2xl bg-secondary p-4">
          <div className="flex items-center gap-2 font-extrabold"><CarFront className="size-5 text-primary" /> Votre véhicule, selon vos besoins</div>
          <p className="mt-2 text-sm text-muted-foreground">Choisissez le type de véhicule et vos dates. Un partenaire SIKA devra confirmer la disponibilité et le tarif.</p>
        </div>

        <section className="space-y-3">
          <h2 className="font-extrabold">Quel véhicule recherchez-vous ?</h2>
          <div className="grid grid-cols-2 gap-2">
            {vehicleTypes.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setVehicleType(item)}
                aria-pressed={vehicleType === item}
                className={`rounded-xl border px-3 py-3 text-sm font-bold ${vehicleType === item ? "border-primary bg-primary/5 text-primary" : "border-border bg-card"}`}
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-extrabold">Lieu et durée</h2>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Ville</span>
            <input value={city} onChange={(event) => setCity(event.target.value)} placeholder="Brazzaville" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Lieu de prise en charge</span>
            <span className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3">
              <MapPin className="size-4 shrink-0 text-primary" />
              <input value={pickup} onChange={(event) => setPickup(event.target.value)} placeholder="Adresse ou quartier" className="min-w-0 flex-1 bg-transparent outline-hidden" />
            </span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="rounded-xl border border-border bg-card px-3 py-2">
              <span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" /> Début</span>
              <input type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={(event) => { setDate(event.target.value); if (returnDate < event.target.value) setReturnDate(event.target.value); }} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden" />
            </label>
            <label className="rounded-xl border border-border bg-card px-3 py-2">
              <span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="size-3.5" /> Fin</span>
              <input type="date" value={returnDate} min={date} onChange={(event) => setReturnDate(event.target.value)} className="mt-1 w-full bg-transparent text-sm font-bold outline-hidden" />
            </label>
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-3">
            <Users className="size-4 text-primary" />
            <span className="text-sm font-semibold">Nombre de passagers</span>
            <select value={passengers} onChange={(event) => setPassengers(event.target.value)} className="ml-auto bg-transparent text-sm font-bold outline-hidden">
              {Array.from({ length: 12 }, (_, index) => String(index + 1)).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        </section>

        <section className="space-y-3">
          <h2 className="font-extrabold">Vos coordonnées</h2>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Nom et prénom</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Votre nom" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Téléphone</span>
            <input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" placeholder="+242 06 000 00 00" className="w-full rounded-xl border border-border bg-card px-3 py-3 outline-hidden" />
          </label>
        </section>

        <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">Cette demande ne réserve pas encore un véhicule automatiquement. Le partenaire confirmera la disponibilité, le prix et les modalités de paiement. Aucun débit n’est effectué ici.</p>
      </div>
      <BottomAction>
        <button type="button" className={cta} onClick={submit}>Envoyer la demande</button>
      </BottomAction>
    </WithNav>
  );
}
