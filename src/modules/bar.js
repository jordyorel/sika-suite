import { hospitalityModule } from './hospitality.js';
import { f } from '../collections.js';

// Bars, lounges, wine cellars and night clubs: same engine (tables, orders, bottles,
// cashier) plus glassware inventory and events / VIP management.
export const bar = hospitalityModule({
  id: 'bar',
  name: { fr: 'Bar & lounge', en: 'Bar & lounge' },
  icon: 'bar',
  color: '#A855F7',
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
            { v: 'shaker', fr: 'Shaker', en: 'Shaker' }, { v: 'pitcher', fr: 'Carafe', en: 'Pitcher' },
            { v: 'plate', fr: 'Assiettes et couverts', en: 'Plates and cutlery' }, { v: 'tray', fr: 'Plateau', en: 'Tray' },
            { v: 'hookah', fr: 'Chicha', en: 'Hookah' }, { v: 'chair', fr: 'Chaise ou tabouret', en: 'Chair or stool' },
            { v: 'fridge', fr: 'Froid', en: 'Cooling' }, { v: 'sound', fr: 'Son et lumière', en: 'Sound and light' },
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
      list: ['name', 'date', 'time', 'status', 'ticketPrice'],
      fields: [
        f('name', 'text', 'Intitulé', 'Title', { required: true }),
        f('date', 'date', 'Date', 'Date', { required: true }),
        f('time', 'time', 'Heure de début', 'Start time'),
        f('status', 'select', 'Statut', 'Status', {
          required: true,
          options: [
            { v: 'planned', fr: 'Prévu', en: 'Planned' }, { v: 'ongoing', fr: 'En cours', en: 'Ongoing' },
            { v: 'finished', fr: 'Terminé', en: 'Finished' }, { v: 'cancelled', fr: 'Annulé', en: 'Cancelled' },
          ],
        }),
        f('ticketPrice', 'number', 'Prix d’entrée (0 = entrée libre)', 'Entry price (0 = free entry)', { min: 0 }),
        f('capacity', 'number', 'Capacité', 'Capacity', { min: 0 }),
        f('vipOnly', 'bool', 'Accès VIP uniquement', 'VIP access only'),
        f('description', 'textarea', 'Description (affichée aux clients)', 'Description (shown to guests)'),
        f('photo', 'file', 'Affiche (affichée aux clients)', 'Poster (shown to guests)', { image: true, accept: 'image/png,image/jpeg,image/webp' }),
      ],
    },
  },
});
