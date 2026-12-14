import { hospitalityModule } from './hospitality.js';

export const restaurant = hospitalityModule({
  id: 'restaurant',
  name: { fr: 'Restaurant', en: 'Restaurant' },
  icon: 'restaurant',
  color: '#7C3AED',
  invoicePrefix: 'RES',
});
