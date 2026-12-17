import { img } from "./images";

export type Dish = {
  id: string;
  name: string;
  desc: string;
  price: number;
  oldPrice?: number;
  discount?: number;
  rating: number;
  image: string;
  category: "jour" | "grillades" | "accompagnements";
};

export type RestaurantInfo = {
  id: string;
  name: string;
  kind: string;
  cuisine: string;
  rating: string;
  reviews: string;
  distance: string;
  delay: string;
  city: string;
  image: string;
  demo?: boolean;
};

export const restaurant: RestaurantInfo = {
  id: "le-palais",
  name: "Le Palais",
  kind: "Restaurant",
  cuisine: "Cuisine locale & africaine",
  rating: "4,7",
  reviews: "1 246 avis",
  distance: "2,3 km",
  delay: "20–35 min",
  city: "Brazzaville",
  image: img.restaurant,
};

export const restaurants: RestaurantInfo[] = [
  restaurant,
  {
    id: "la-braise-242",
    name: "La Braise 242",
    kind: "Restaurant",
    cuisine: "Poulet braisé · Grillades",
    rating: "4,6",
    reviews: "320 avis",
    distance: "3,1 km",
    delay: "25–40 min",
    city: "Brazzaville",
    image: img.pouletBraise,
    demo: true,
  },
  {
    id: "saveurs-du-congo",
    name: "Saveurs du Congo",
    kind: "Restaurant",
    cuisine: "Poissons · Cuisine congolaise",
    rating: "4,5",
    reviews: "184 avis",
    distance: "4,0 km",
    delay: "30–45 min",
    city: "Brazzaville",
    image: img.poisson,
    demo: true,
  },
];

export function getRestaurant(id: string) {
  return restaurants.find((item) => item.id === id);
}

export const dishes: Dish[] = [
  { id: "poulet-braise", name: "Poulet braisé", desc: "Riz et plantain", price: 5900, oldPrice: 8500, discount: 30, rating: 4.8, image: img.pouletBraise, category: "jour" },
  { id: "poulet-dg", name: "Poulet DG", desc: "Plantains et légumes", price: 6500, rating: 4.6, image: img.pouletDg, category: "jour" },
  { id: "poisson-braise", name: "Poisson braisé", desc: "Oignons et plantain", price: 7500, rating: 4.7, image: img.poisson, category: "grillades" },
  { id: "pizza-royale", name: "Pizza royale", desc: "Tomates, poivrons, olives", price: 6500, oldPrice: 8700, discount: 25, rating: 4.5, image: img.pizza, category: "grillades" },
  { id: "jus-naturel", name: "Jus naturel", desc: "Orange et mangue pressées", price: 1200, oldPrice: 1500, discount: 20, rating: 4.9, image: img.jus, category: "accompagnements" },
];

export const deals = ["poulet-braise", "jus-naturel", "pizza-royale"]
  .map((id) => dishes.find((d) => d.id === id))
  .filter((d): d is Dish => Boolean(d));

export function getDish(id: string) {
  return dishes.find((d) => d.id === id);
}

export type EventItem = {
  id: string;
  title: string;
  place: string;
  date: string;
  tags: string[];
  category: "concerts" | "spectacles" | "sports";
  image: string;
  about: string;
  tickets: { id: string; name: string; price: number }[];
};

export const events: EventItem[] = [
  {
    id: "grand-concert",
    title: "Grand Concert à Brazzaville",
    place: "Stade Municipal, Brazzaville",
    date: "Sam. 27 Déc. à 20h00",
    tags: ["Concert", "Musique"],
    category: "concerts",
    image: img.concert,
    about: "Un grand concert avec plusieurs artistes de la scène locale et internationale.",
    tickets: [
      { id: "standard", name: "Entrée Standard", price: 5000 },
      { id: "vip", name: "Entrée VIP", price: 15000 },
    ],
  },
  {
    id: "festival-musique",
    title: "Festival de la Musique",
    place: "Stade Municipal",
    date: "17 – 19 Jan.",
    tags: ["Festival", "Musique"],
    category: "concerts",
    image: img.festival,
    about: "Trois jours de musique en plein air avec des artistes de tout le continent.",
    tickets: [
      { id: "jour", name: "Pass 1 jour", price: 4000 },
      { id: "3jours", name: "Pass 3 jours", price: 10000 },
    ],
  },
  {
    id: "match-de-gala",
    title: "Match de Gala",
    place: "Stade Alphonse Massamba",
    date: "Dim. 12 Jan.",
    tags: ["Sport", "Football"],
    category: "sports",
    image: img.match,
    about: "Une rencontre de gala entre deux sélections de légendes du football.",
    tickets: [
      { id: "tribune", name: "Tribune", price: 3000 },
      { id: "honneur", name: "Tribune d'honneur", price: 8000 },
    ],
  },
  {
    id: "conference-tech",
    title: "Conférence Tech",
    place: "Palais des Congrès",
    date: "Ven. 24 Jan.",
    tags: ["Conférence", "Tech"],
    category: "spectacles",
    image: img.conference,
    about: "Une journée de conférences et de rencontres autour du numérique en Afrique centrale.",
    tickets: [{ id: "standard", name: "Entrée Standard", price: 2500 }],
  },
];

export function getEvent(id: string) {
  return events.find((e) => e.id === id);
}

export const paymentMethods = [
  { id: "mtn", name: "MTN Mobile Money", sub: "MoMo du réseau MTN Congo", label: "MTN Mobile Money" },
  { id: "airtel", name: "Airtel Money", sub: "Airtel Congo", label: "Airtel Money" },
] as const;

export type PaymentId = (typeof paymentMethods)[number]["id"];
