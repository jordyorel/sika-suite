// Accounts of the management app: signed in with a phone number and a password.
//
// Only the owner and the managers have one, plus the accountant (accounting space alone) and the
// riders, who see their own runs and nothing else. Waiters, bartenders, cashiers and cooks work on the shared screens (src/screens.js).

/** Country codes offered at sign-in (public/js/phone.js shows them). */
const CODES = ['242', '241', '243', '237', '225', '221', '228', '229', '223', '226', '224', '227', '233', '234', '236', '235', '240', '212', '33', '32', '41', '1'];

/** International number with digits only, e.g. "+242 06 500 00 00" → "+242065000000"; '' when it is not one. */
export function accountPhone(v) {
  const raw = String(v || '').trim().replace(/^00/, '+');
  const digits = raw.replace(/\D/g, '');
  return raw.startsWith('+') && digits.length >= 9 && digits.length <= 15 ? `+${digits}` : '';
}
/** What two writings of a number have in common: some people drop the 0 after the country code. */
export function phoneKey(v) {
  const digits = accountPhone(v).slice(1);
  const code = CODES.find((c) => digits.startsWith(c));
  return code ? code + digits.slice(code.length).replace(/^0+/, '') : digits;
}

/** The account someone signs in with: a number, or the e-mail of an account made before numbers. */
export function findAccount(store, login) {
  if (String(login).includes('@')) return store.getUserByEmail(String(login).trim().toLowerCase());
  const key = phoneKey(login);
  return key ? store.getUserByPhone(key) : null;
}

/** The jobs an account can be given. */
export const ACCOUNT_ROLES = ['manager', 'accountant', 'driver'];
/** Accounts these jobs had before the shared screens. */
const RETIRED = ['cashier', 'waiter', 'kitchen', 'barman', 'employee'];
export const isRetired = (u) => RETIRED.includes(u.role) && !u.demoRole && !u.superAdmin;

/**
 * Closes the accounts of the jobs that no longer have one (run when the server starts). Nothing is
 * deleted: the names stay on past sales.
 */
export function closeRetiredAccounts(store) {
  let closed = 0;
  for (const u of store.listUsers(undefined)) {
    if (!isRetired(u) || u.active === false) continue;
    u.active = false;
    store.saveUser(u);
    store.deleteUserSessions(u.id);
    closed += 1;
  }
  return closed;
}
