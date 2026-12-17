import type { PaymentId } from "@/lib/data";

const logos: Record<PaymentId, string> = {
  mtn: "https://pbs.twimg.com/profile_images/1943636945680089089/eO-BYSZJ_400x400.jpg",
  airtel: "https://eu-images.contentstack.com/v3/assets/blt7dacf616844cf077/bltf47b2d5e5ec3c9e9/6ab3a5ba79b97f72eea45670/Airtel_Money_1280.png?auto=webp&disable=upscale&quality=80&width=1280",
};

const labels: Record<PaymentId, string> = {
  mtn: "Logo MTN MoMo Congo",
  airtel: "Logo Airtel Money",
};

export function PaymentMethodLogo({
  provider,
  className = "size-14",
}: {
  provider: PaymentId;
  className?: string;
}) {
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/40 bg-white p-1.5 ${className}`}>
      <img
        src={logos[provider]}
        alt={labels[provider]}
        loading="eager"
        className="max-h-full max-w-full object-contain"
      />
    </span>
  );
}
