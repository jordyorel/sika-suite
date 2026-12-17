import { createFileRoute, Link } from "@tanstack/react-router";

import { venueButton, VenueList } from "@/components/venue-list";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/lounge")({
  head: () => seo("Lounge", "Lounges et bars chics à Brazzaville : réservez votre table."),
  component: () => (
    <VenueList
      title="Lounge"
      venues={[
        {
          name: "Le Lounge 242",
          tagline: "Ambiance chic · Cocktails · Musique",
          distance: "1,8 km",
          rating: "4,6",
          image: img.lounge,
          action: (
            <Link
              to="/etablissement/$id"
              params={{ id: "lounge-242" }}
              className={venueButton}
            >
              Voir la fiche
            </Link>
          ),
        },
      ]}
    />
  ),
});
