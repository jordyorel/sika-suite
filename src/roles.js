// Role-based access control. Permissions are strings "<module>.<area>".
// "*" grants everything, "<module>.*" grants every area of one module.
export const ROLES = {
  owner: {
    label: { fr: 'Propriétaire', en: 'Owner' },
    perms: ['*'],
    assignable: false,
  },
  admin: {
    label: { fr: 'Administrateur', en: 'Administrator' },
    perms: ['*'],
    assignable: true,
  },
  manager: {
    label: { fr: 'Manager', en: 'Manager' },
    // Also runs the team (core.users), below their own rank only: see /api/members.
    perms: ['restaurant.*', 'bar.*', 'core.settings', 'core.supervise', 'core.users'],
    assignable: true,
  },
  cashier: {
    label: { fr: 'Caissier', en: 'Cashier' },
    // Takes payments, cancels orders, closes the till. No back office.
    perms: ['restaurant.pos', 'restaurant.cash', 'bar.pos', 'bar.cash'],
    assignable: true,
  },
  waiter: {
    label: { fr: 'Serveur', en: 'Waiter' },
    // Takes orders and serves ready dishes. Cannot take payments or cancel a whole order.
    perms: ['restaurant.pos', 'restaurant.serve', 'bar.pos', 'bar.serve'],
    assignable: true,
  },
  kitchen: {
    label: { fr: 'Cuisinier', en: 'Cook' },
    // Kitchen screen only (restaurants, and lounges with a kitchen).
    perms: ['restaurant.kitchen', 'bar.kitchen'],
    assignable: true,
  },
  barman: {
    label: { fr: 'Barman', en: 'Bartender' },
    // Behind the bar: the drinks screen, takes orders and serves. In a bar, lounge or club also takes payment.
    perms: ['restaurant.bar', 'restaurant.pos', 'restaurant.serve', 'bar.pos', 'bar.serve', 'bar.bar', 'bar.cash'],
    assignable: true,
  },
  driver: {
    label: { fr: 'Livreur', en: 'Rider' },
    // Delivery runs only: takes a free run, leaves, hands it over.
    perms: ['restaurant.deliver', 'bar.deliver'],
    assignable: true,
  },
  accountant: {
    label: { fr: 'Comptable', en: 'Accountant' },
    perms: ['restaurant.reports', 'bar.reports'],
    assignable: true,
  },
  employee: {
    label: { fr: 'Employé (lecture)', en: 'Employee (read only)' },
    perms: ['restaurant.read', 'bar.read'],
    assignable: true,
  },
};

export function permsFor(role) {
  return ROLES[role]?.perms ?? [];
}

/** Does a permission list grant `perm`? Accepts a single permission or a list (any of). */
export function can(perms, perm) {
  const wanted = Array.isArray(perm) ? perm : [perm];
  return wanted.some((w) => perms.includes('*') || perms.includes(w) ||
    perms.some((p) => p.endsWith('.*') && w.startsWith(p.slice(0, -1))));
}
