import { MapPin } from "lucide-react";
import type { ReactNode } from "react";

import { Rating, ServiceBar, WithNav } from "@/components/sika";

export type Venue = {
  name: string;
  tagline: string;
  distance: string;
  rating: string;
  image: string;
  action: ReactNode;
};

export function VenueList({ title, venues }: { title: string; venues: Venue[] }) {
  return (
    <WithNav>
      <ServiceBar title={title} />
      <ul className="space-y-4 px-4">
        {venues.map((v, i) => (
          <li key={v.name} className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
            <img
              src={v.image}
              alt={v.name}
              width={1100}
              height={619}
              {...(i === 0 ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
              className="aspect-video w-full object-cover"
            />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-4">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-extrabold">{v.name}</h2>
                <p className="truncate text-sm text-muted-foreground">{v.tagline}</p>
                <p className="mt-1 flex items-center gap-3 text-sm">
                  <Rating value={v.rating} />
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <MapPin className="size-3.5" /> {v.distance}
                  </span>
                </p>
              </div>
              {v.action}
            </div>
          </li>
        ))}
      </ul>
    </WithNav>
  );
}

export const venueButton =
  "shrink-0 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-cta";
