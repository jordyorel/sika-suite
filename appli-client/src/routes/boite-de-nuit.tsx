import { createFileRoute, Link } from "@tanstack/react-router";

import { venueButton, VenueList } from "@/components/venue-list";
import { img } from "@/lib/images";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/boite-de-nuit")({
  head: () => seo("Boîte de nuit", "Boîtes de nuit et soirées à Brazzaville : réservez votre entrée."),
  component: () => (
    <VenueList
      title="Boîte de nuit"
      venues={[
        {
          name: "Club Élégance",
          tagline: "DJ Live · Soirée spéciale",
          distance: "3,2 km",
          rating: "4,5",
          image: img.club,
          action: (
            <Link
              to="/etablissement/$id"
              params={{ id: "club-elegance" }}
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
