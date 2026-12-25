// Writes down a first fleet at a rental company, through the API, as its manager would do by hand:
//   SIKA_EMAIL=… SIKA_PASSWORD=… node scripts/rental-fleet.js http://127.0.0.1:4000
// The company still has to give, for each vehicle, its plate and its insurance: until then it is not rented.
// The prices, deposits, colours and equipment are a starting point to correct; the pictures show the model
// (see fleet-img/CREDITS.md), not the vehicle itself. Run twice, it adds nothing.
import { readFileSync } from 'node:fs';

const base = process.argv[2];
const { SIKA_EMAIL: email, SIKA_PASSWORD: password } = process.env;
if (!base || !email || !password) { console.error('SIKA_EMAIL=… SIKA_PASSWORD=… node scripts/rental-fleet.js <address of SIKA Suite>'); process.exit(1); }
let token;
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(json)}`);
  return json;
}
const picture = (name) => ({ name: `${name}.jpg`, type: 'image/jpeg', data: `data:image/jpeg;base64,${readFileSync(new URL(`fleet-img/${name}.jpg`, import.meta.url)).toString('base64')}` });

const suv = { category: 'suv', gearbox: 'auto', ac: true, outside: true, outsideFee: 30000, weekDiscount: 10, monthDiscount: 20, onApp: true, description: 'Photos du modèle, en attendant celles du véhicule.' };
const leopard5 = { ...suv, brand: 'BYD', model: 'Léopard 5 (Denza B5)', fuel: 'hybrid', seats: 5, equipment: ['awd', 'leather', 'coolSeats', 'heatedSeats', 'sunroof', 'fridge', 'camera', 'wireless'], priceSelf: 110000, priceDriver: 130000, deposit: 500000 };
const fortuner = { ...suv, brand: 'Toyota', model: 'Fortuner', year: 2024, color: 'black', fuel: 'diesel', seats: 7, equipment: ['sensors', 'cruise', 'phone'], priceSelf: 80000, priceDriver: 100000, deposit: 300000 };
const FLEET = [
  [{ ...leopard5, color: 'black' }, ['leo5a', 'leo5b']],
  [{ ...leopard5, color: 'black' }, ['leo5c', 'leo5b']],
  [{ ...leopard5, color: 'blue' }, ['leo5d']],
  [{ ...suv, brand: 'BYD', model: 'Léopard 7', color: 'grey', fuel: 'hybrid', seats: 5, equipment: ['coolSeats', 'heatedSeats', 'sunroof', 'wireless'], priceSelf: 100000, priceDriver: 120000, deposit: 500000 }, ['leo7d', 'leo7b']],
  [fortuner, ['fort3', 'fort4']],
  [fortuner, ['fort4', 'fort3']],
  [fortuner, ['fort3', 'fort4']],
  [{ ...suv, brand: 'Toyota', model: 'Land Cruiser 300', trim: 'VX-R', color: 'black', fuel: 'diesel', seats: 7, equipment: ['awd', 'sunroof', 'camera360'], priceSelf: 110000, priceDriver: 130000, deposit: 500000 }, ['lc2', 'lc1', 'lc3']],
  [{ ...suv, brand: 'Toyota', model: 'Prado', trim: 'VX-R', year: 2024, color: 'white', fuel: 'diesel', seats: 7, equipment: ['awd', 'leather', 'coolSeats', 'phone', 'wireless'], priceSelf: 100000, priceDriver: 120000, deposit: 500000 }, ['prado1']],
];

token = (await call('POST', '/api/auth/login', { email, password })).token;
const list = await call('GET', '/api/m/rental/vehicles');
const known = (list.items || list).map((v) => v.name);
for (const [car, [photo, photo2, photo3]] of FLEET) {
  const name = `${car.brand} ${car.model}`;
  if (known.includes(name)) { console.log('déjà là :', name); continue; }
  await call('POST', '/api/m/rental/vehicles', { ...car, photo: picture(photo), ...(photo2 ? { photo2: picture(photo2) } : {}), ...(photo3 ? { photo3: picture(photo3) } : {}) });
  console.log('ajouté :', name);
}
