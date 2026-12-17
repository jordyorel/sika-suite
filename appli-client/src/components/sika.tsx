import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronLeft,
  Compass,
  Home,
  LayoutGrid,
  Minus,
  Plus,
  Star,
  Ticket,
  User,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import sikaSuiteLogo from "@/assets/sika-suite-logo.png";

export const cta =
  "flex h-13 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-bold text-primary-foreground shadow-cta transition active:scale-[0.98] disabled:opacity-50";
export const ctaGhost =
  "flex h-13 w-full items-center justify-center gap-2 rounded-full border border-border bg-card px-6 text-base font-bold text-foreground shadow-card transition active:scale-[0.98]";
export const card = "rounded-2xl border border-border/60 bg-card shadow-card";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 44" className={cn("fill-gold", className)} aria-hidden="true">
      <path d="M34 2 9 13c-6 2.6-6 9.4 0 11.8l9 3.7L2 37l4 5 25-12c6-2.9 6-9.5 0-11.9l-9-3.6L37 7z" />
    </svg>
  );
}

export function Logo({ tagline, className }: { tagline?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col items-start gap-1", className)}>
      <img
        src={sikaSuiteLogo}
        alt="Sika Suite"
        width={316}
        height={67}
        className="block h-10 w-auto max-w-[176px] object-contain"
      />
      {tagline ? (
        <span className="pl-1 text-[10px] font-semibold tracking-wide opacity-75">
          {tagline}
        </span>
      ) : null}
    </div>
  );
}

function useBack() {
  const router = useRouter();
  const navigate = useNavigate();
  return () => {
    if (window.history.length > 1) router.history.back();
    else void navigate({ to: "/" });
  };
}

export function TopBar({ title, subtitle }: { title: string; subtitle?: string }) {
  const back = useBack();
  return (
    <header className="sticky top-0 z-20 grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center bg-background/95 px-3 py-3 backdrop-blur-sm">
      <button
        type="button"
        onClick={back}
        aria-label="Retour"
        className="flex size-10 items-center justify-center rounded-full hover:bg-muted"
      >
        <ChevronLeft className="size-6" />
      </button>
      <div className="min-w-0 text-center">
        <h1 className="truncate text-lg font-bold">{title}</h1>
        {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
      </div>
    </header>
  );
}

/** Round back button laid over a photo. */
export function FloatingBack() {
  const back = useBack();
  return (
    <button
      type="button"
      onClick={back}
      aria-label="Retour"
      className="flex size-10 items-center justify-center rounded-full bg-foreground/45 text-background backdrop-blur-sm"
    >
      <ArrowLeft className="size-5" />
    </button>
  );
}

/** Left-aligned header used on the service pages. */
export function ServiceBar({ title }: { title: string }) {
  const back = useBack();
  return (
    <header className="sticky top-0 z-20 flex items-center gap-2 bg-background/95 px-3 py-3 backdrop-blur-sm">
      <button
        type="button"
        onClick={back}
        aria-label="Retour"
        className="flex size-10 items-center justify-center rounded-full hover:bg-muted"
      >
        <ArrowLeft className="size-5" />
      </button>
      <h1 className="truncate text-lg font-bold">{title}</h1>
    </header>
  );
}

const tabs = [
  { to: "/", label: "Accueil", icon: Home },
  { to: "/decouvrir", label: "Découvrir", icon: Compass },
  { to: "/plus", label: "Plus", icon: LayoutGrid },
  { to: "/mes-billets", label: "Mes billets", icon: Ticket },
  { to: "/moi", label: "Moi", icon: User },
] as const;

export function BottomNav() {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Navigation principale"
      className="fixed bottom-0 left-1/2 z-30 grid w-full max-w-[430px] -translate-x-1/2 grid-cols-5 border-t border-border bg-card px-2 pt-2 pb-3"
    >
      {tabs.map((t) => {
        const active = t.to === "/" ? pathname === "/" : pathname.startsWith(t.to);
        return (
          <Link
            key={t.to}
            to={t.to}
            className={cn(
              "relative flex flex-col items-center gap-1 text-xs font-medium",
              active ? "font-bold text-primary" : "text-foreground/80",
            )}
          >
            <span className="relative">
              <t.icon className={cn("size-6", active && "fill-primary/15")} />
            </span>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Page body that leaves room for the bottom navigation. */
export function WithNav({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("pb-24", className)}>
      {children}
      <BottomNav />
    </div>
  );
}

/** Action area pinned to the bottom of the phone column. */
export function BottomAction({ children }: { children: ReactNode }) {
  return (
    <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-[430px] -translate-x-1/2 space-y-3 bg-linear-to-t from-background via-background to-transparent px-4 pt-6 pb-5">
      {children}
    </div>
  );
}

export function Stepper({
  qty,
  onChange,
  label,
}: {
  qty: number;
  onChange: (qty: number) => void;
  label: string;
}) {
  return (
    <div className="flex shrink-0 items-center rounded-lg border border-border bg-card">
      <button
        type="button"
        aria-label={`Retirer ${label}`}
        onClick={() => onChange(qty - 1)}
        className="flex size-8 items-center justify-center"
      >
        <Minus className="size-4" />
      </button>
      <span className="w-6 text-center text-sm font-bold">{qty}</span>
      <button
        type="button"
        aria-label={`Ajouter ${label}`}
        onClick={() => onChange(qty + 1)}
        className="flex size-8 items-center justify-center"
      >
        <Plus className="size-4" />
      </button>
    </div>
  );
}

export function Rating({ value, className }: { value: string | number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm font-bold text-orange", className)}>
      <Star className="size-3.5 fill-gold text-gold" />
      {String(value).replace(".", ",")}
    </span>
  );
}

export function Radio({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full border-2",
        checked ? "border-primary bg-primary" : "border-muted-foreground/50",
      )}
    >
      {checked ? <span className="size-2 rounded-full bg-primary-foreground" /> : null}
    </span>
  );
}

export function IconTile({
  icon: Icon,
  tone,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: "primary" | "orange" | "violet" | "sky" | "success" | "gold" | "muted";
  className?: string;
}) {
  const tones = {
    primary: "bg-linear-to-br from-primary/80 to-primary text-primary-foreground",
    orange: "bg-linear-to-br from-gold to-orange text-primary-foreground",
    violet: "bg-linear-to-br from-violet/75 to-violet text-primary-foreground",
    sky: "bg-linear-to-br from-sky/70 to-sky text-primary-foreground",
    success: "bg-linear-to-br from-success/70 to-success text-primary-foreground",
    gold: "bg-gold text-gold-foreground",
    muted: "bg-muted text-muted-foreground",
  } as const;
  return (
    <span
      className={cn(
        "flex size-13 shrink-0 items-center justify-center rounded-2xl shadow-card",
        tones[tone],
        className,
      )}
    >
      <Icon className="size-7" />
    </span>
  );
}

/** Illustrative street map; purely decorative. */
export function FauxMap({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={cn("relative overflow-hidden bg-map", className)}>
      <svg
        className="absolute inset-0 size-full"
        viewBox="0 0 400 300"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <g className="fill-none stroke-card" strokeLinecap="round">
          <path d="M-20 60 420 110M-20 190 420 150M-20 270 420 240" strokeWidth="14" />
          <path d="M70 -20 110 320M210 -20 190 320M320 -20 350 320" strokeWidth="12" />
          <path d="M-20 10 420 30M-20 130 420 200M150 -20 260 320M20 -20 10 320" strokeWidth="5" />
        </g>
        <g className="fill-muted">
          <rect x="120" y="70" width="60" height="50" rx="6" />
          <rect x="225" y="165" width="80" height="55" rx="6" />
          <rect x="30" y="205" width="50" height="45" rx="6" />
        </g>
        <path d="M-20 300 120 285 260 300 420 280V320H-20z" className="fill-sky/25" />
      </svg>
      <span className="absolute bottom-10 left-5 text-sm font-medium text-muted-foreground">
        Brazzaville
      </span>
      {children}
    </div>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center px-8 py-20 text-center">
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{text}</p>
      <Link to="/" className={cn(cta, "mt-6 w-auto")}>
        Retour à l'accueil
      </Link>
    </div>
  );
}
