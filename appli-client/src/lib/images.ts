// Photos of the demo. Lovable keeps them on its own storage, which refuses requests from outside,
// so each photo is a file in src/assets/photos/<name>.jpg (or .jpeg / .png / .webp). A name with
// no file yet gets a coloured placeholder, so every screen still lays out.
const files = import.meta.glob<string>("../assets/photos/*.{jpg,jpeg,png,webp}", {
  eager: true,
  query: "?url",
  import: "default",
});

const names = {
  arcade: "arcade", avatar: "avatar", bus: "bus", club: "club", concert: "concert",
  conference: "conference", delivered: "delivered", driver: "driver", festival: "festival",
  headphones: "headphones", jus: "jus", lounge: "lounge", match: "match", movie: "movie",
  pizza: "pizza", plane: "plane", poisson: "poisson", pouletBraise: "poulet-braise",
  pouletDg: "poulet-dg", restaurant: "restaurant", watch: "watch",
} as const;

const tints = ["#2B0964", "#851ECD", "#EF003D", "#0C84FA", "#FB7C00", "#00B04D"];

function placeholder(label: string, i: number) {
  const c = tints[i % tints.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#EBE4FA"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><text x="200" y="160" font-family="sans-serif" font-size="22" fill="#fff" fill-opacity=".75" text-anchor="middle">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function photo(file: string, i: number) {
  const hit = Object.entries(files).find(([path]) => new RegExp(`/${file}\\.(jpe?g|png|webp)$`).test(path));
  return hit ? hit[1] : placeholder(file, i);
}

export const img = Object.fromEntries(
  Object.entries(names).map(([key, file], i) => [key, photo(file, i)]),
) as Record<keyof typeof names, string>;
