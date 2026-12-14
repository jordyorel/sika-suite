import { hospitalityModule } from './hospitality.js';
import { f } from '../collections.js';

// Bars, lounges, wine cellars and night clubs: same engine (tables, orders, bottles,
// cashier) plus glassware inventory and events / VIP management.
export const bar = hospitalityModule({
  id: 'bar',
  name: { fr: 'Bar & lounge', en: 'Bar & lounge' },
  icon: 'bar',
  color: '#A855F7',
  invoicePrefix: 'BAR',
  extraCollections: {
    glasses: {
      label: { fr: 'Verres & équipements', en: 'Glassware & equipment' }, read: 'bar.read', write: 'bar.manage',
      list: ['name', 'type', 'qty', 'broken'],
      fields: [
        f('name', 'text', 'Désignation', 'Designation', { required: true }),
        f('type', 'select', 'Type', 'Type', {
          options: [
            { v: 'highball', fr: 'Highball', en: 'Highball' }, { v: 'rocks', fr: 'Old fashioned / rocks', en: 'Rocks' },
            { v: 'flute', fr: 'Flûte', en: 'Flute' }, { v: 'shot', fr: 'Shot', en: 'Shot' },
            { v: 'cocktail', fr: 'Coupe cocktail', en: 'Cocktail glass' }, { v: 'wine', fr: 'Verre à vin', en: 'Wine glass' },
            { v: 'mug', fr: 'Chope', en: 'Beer mug' }, { v: 'bucket', fr: 'Seau à glace', en: 'Ice bucket' },
            { v: 'other', fr: 'Autre', en: 'Other' },
          ],
        }),
        f('qty', 'number', 'Quantité en service', 'Quantity in service', { min: 0 }),
        f('broken', 'number', 'Casses / pertes', 'Breakages / losses', { min: 0 }),
        f('notes', 'textarea', 'Notes', 'Notes'),
      ],
    },
    events: {
      label: { fr: 'Événements', en: 'Events' }, read: 'bar.read', write: 'bar.manage', feature: 'reservations',
      list: ['name', 'date', 'status', 'ticketPrice'],
      fields: [
        f('name', 'text', 'Intitulé', 'Title', { required: true }),
        f('date', 'date', 'Date', 'Date', { required: true }),
        f('status', 'select', 'Statut', 'Status', {
          required: true,
          options: [
            { v: 'planned', fr: 'Prévu', en: 'Planned' }, { v: 'ongoing', fr: 'En cours', en: 'Ongoing' },
            { v: 'finished', fr: 'Terminé', en: 'Finished' }, { v: 'cancelled', fr: 'Annulé', en: 'Cancelled' },
          ],
        }),
        f('ticketPrice', 'number', 'Prix d’entrée', 'Entry price', { min: 0 }),
        f('capacity', 'number', 'Capacité', 'Capacity', { min: 0 }),
        f('vipOnly', 'bool', 'Accès VIP uniquement', 'VIP access only'),
        f('description', 'textarea', 'Description', 'Description'),
      ],
    },
  },
});
