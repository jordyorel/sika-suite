// How venues pay their Sika subscription, and how the platform team follows it.
//
// Pilot (manual): the venue picks an offer, sees the platform's MTN / Airtel numbers, bank
// details or cash instructions with its own payment reference, and reports "I have paid".
// A super-administrator checks the money arrived and activates the offer until a date.
//
// Later (online): an aggregator (SasPay or another) can be plugged in through PROVIDERS below.
// Its webhook would call `confirmPayment()` exactly like the super-administrator does by hand.
import { HttpError } from './http.js';
import { PLANS } from './plans.js';

export const PLATFORM = 'platform'; // partition of the platform's own records
const SETTINGS = 'platform_settings';
export const PAYMENTS = 'platform_payments';
export const PAY_METHODS = ['mtn', 'airtel', 'bank', 'cash', 'online'];

/** Online payment providers. None is active in the pilot. */
export const PROVIDERS = {
  manual: { label: 'Paiement manuel (MoMo, virement, espèces)', active: true },
  saspay: { label: 'SasPay', active: false, note: 'À brancher : clé API, URL de retour et webhook /api/billing/webhook/saspay' },
};

const DEFAULT_SETTINGS = {
  currency: 'XAF',
  // Monthly price of each offer; null = "price to come".
  prices: { essentiel: null, pro: null, premium: null },
  payment: {
    mtn: { enabled: false, number: '', name: '' },
    airtel: { enabled: false, number: '', name: '' },
    bank: { enabled: false, bank: '', holder: '', account: '', swift: '' },
    cash: { enabled: true, instructions: 'Réglez en espèces auprès de l’équipe Sika contre un reçu.' },
  },
  contact: { phone: '', email: '', whatsapp: '', whatsapp2: '' }, // whatsapp2: a second number, not required
  provider: 'manual',
  // Who opens an account: 'request' (the Sika team, after a word on WhatsApp) or 'open' (anyone, on the site).
  signup: 'request',
};

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

export function platformSettings(store) {
  const saved = store.find(SETTINGS, PLATFORM, 'settings') || {};
  const merge = (a, b) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k,
    v && typeof v === 'object' && !Array.isArray(v) ? merge(v, b?.[k] || {}) : (b?.[k] ?? v)]));
  return merge(DEFAULT_SETTINGS, saved);
}

export function savePlatformSettings(store, input) {
  const cur = platformSettings(store);
  const b = input || {};
  const price = (v) => (v === null || v === '' || v === undefined ? null : Math.max(0, Math.round(Number(v)) || 0));
  const next = {
    id: 'settings', companyId: PLATFORM,
    currency: str(b.currency ?? cur.currency, 3).toUpperCase() || 'XAF',
    prices: Object.fromEntries(Object.keys(PLANS).map((p) => [p, b.prices && p in b.prices ? price(b.prices[p]) : cur.prices[p]])),
    payment: {
      mtn: { enabled: !!(b.payment?.mtn?.enabled ?? cur.payment.mtn.enabled), number: str(b.payment?.mtn?.number ?? cur.payment.mtn.number, 30), name: str(b.payment?.mtn?.name ?? cur.payment.mtn.name, 120) },
      airtel: { enabled: !!(b.payment?.airtel?.enabled ?? cur.payment.airtel.enabled), number: str(b.payment?.airtel?.number ?? cur.payment.airtel.number, 30), name: str(b.payment?.airtel?.name ?? cur.payment.airtel.name, 120) },
      bank: {
        enabled: !!(b.payment?.bank?.enabled ?? cur.payment.bank.enabled), bank: str(b.payment?.bank?.bank ?? cur.payment.bank.bank, 120),
        holder: str(b.payment?.bank?.holder ?? cur.payment.bank.holder, 120), account: str(b.payment?.bank?.account ?? cur.payment.bank.account, 80),
        swift: str(b.payment?.bank?.swift ?? cur.payment.bank.swift, 20),
      },
      cash: { enabled: !!(b.payment?.cash?.enabled ?? cur.payment.cash.enabled), instructions: str(b.payment?.cash?.instructions ?? cur.payment.cash.instructions, 500) },
    },
    contact: { phone: str(b.contact?.phone ?? cur.contact.phone, 30), email: str(b.contact?.email ?? cur.contact.email, 120), whatsapp: str(b.contact?.whatsapp ?? cur.contact.whatsapp, 30), whatsapp2: str(b.contact?.whatsapp2 ?? cur.contact.whatsapp2, 30) },
    provider: PROVIDERS[b.provider]?.active ? b.provider : 'manual',
    signup: ['request', 'open'].includes(b.signup) ? b.signup : cur.signup,
  };
  return store.save(SETTINGS, next);
}

/** Reference the venue writes in the transfer / MoMo reason, e.g. SIKA-4112F9. */
export const paymentReference = (company) => `SIKA-${String(company.groupId || company.id).replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/** What a venue sees to pay: the enabled methods only. */
export function paymentInstructions(store, company) {
  const s = platformSettings(store);
  const p = s.payment;
  return {
    currency: s.currency,
    prices: s.prices,
    reference: paymentReference(company),
    methods: [
      p.mtn.enabled && p.mtn.number ? { id: 'mtn', label: 'MTN Mobile Money', number: p.mtn.number, name: p.mtn.name } : null,
      p.airtel.enabled && p.airtel.number ? { id: 'airtel', label: 'Airtel Money', number: p.airtel.number, name: p.airtel.name } : null,
      p.bank.enabled && p.bank.account ? { id: 'bank', label: 'Virement bancaire', bank: p.bank.bank, holder: p.bank.holder, account: p.bank.account, swift: p.bank.swift } : null,
      p.cash.enabled ? { id: 'cash', label: 'Espèces', instructions: p.cash.instructions } : null,
    ].filter(Boolean),
    contact: s.contact,
    online: s.provider !== 'manual',
  };
}

/** A venue reports a payment made outside the app; the platform team checks it. */
export function reportPayment(store, company, user, body) {
  const b = body || {};
  const method = String(b.method || '');
  if (!PAY_METHODS.includes(method) || method === 'online') throw new HttpError(400, 'validation', 'Mode de paiement invalide / Invalid method', { fields: { method: 'option' } });
  const amount = Math.round(Number(b.amount));
  if (!(amount > 0)) throw new HttpError(400, 'validation', 'Montant invalide / Invalid amount', { fields: { amount: 'number' } });
  const months = Math.min(24, Math.max(1, Math.round(Number(b.months) || 1)));
  const pending = store.list(PAYMENTS, company.id, (x) => x.status === 'reported');
  if (pending.length >= 5) throw new HttpError(429, 'too_many_reports', 'Plusieurs paiements attendent déjà une vérification / Several payments are already waiting');
  return store.insert(PAYMENTS, {
    companyId: company.id, companyName: company.name, plan: company.plan, months, amount, method,
    reference: paymentReference(company), transaction: str(b.transaction, 80), note: str(b.note, 500),
    status: 'reported', reportedBy: user.name, reportedById: user.id,
  });
}

/**
 * Activate, extend or suspend a venue's offer (super-administrator, or later an aggregator webhook).
 * Applied to every venue of the same owner so one subscription covers all sites.
 */
export function setSubscription(store, companyId, { plan, status, until, note }, by) {
  const company = store.getCompany(companyId);
  if (!company) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
  if (!['active', 'suspended', 'trial'].includes(status)) throw new HttpError(400, 'validation', 'Statut invalide / Invalid status', { fields: { status: 'option' } });
  if (status === 'active') {
    if (!PLANS[plan]) throw new HttpError(400, 'validation', 'Offre inconnue / Unknown plan', { fields: { plan: 'option' } });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(until || ''))) throw new HttpError(400, 'validation', 'Date de fin requise / End date required', { fields: { until: 'date' } });
  }
  if (status === 'trial' && !/^\d{4}-\d{2}-\d{2}$/.test(String(until || ''))) throw new HttpError(400, 'validation', 'Date de fin requise / End date required', { fields: { until: 'date' } });
  const at = new Date().toISOString();
  const group = company.groupId
    ? store.listCompanies().filter((c) => (c.groupId || c.id) === company.groupId)
    : [company];
  for (const c of group) {
    if (status === 'trial') {
      c.plan = 'trial';
      c.trialEndsAt = `${until}T23:59:59.000Z`;
      c.subscription = { status: 'trial', updatedAt: at, by, note: str(note, 300) };
    } else if (status === 'suspended') {
      c.subscription = { ...(c.subscription || {}), status: 'suspended', suspendedAt: at, by, note: str(note, 300) };
    } else {
      c.plan = plan;
      c.subscription = { status: 'active', paidUntil: until, activatedAt: at, by, note: str(note, 300), chosenAt: c.subscription?.chosenAt || at };
    }
    store.saveCompany(c);
  }
  return store.getCompany(companyId);
}

export function decidePayment(store, paymentId, decision, by) {
  const p = store.list(PAYMENTS, undefined, (x) => x.id === paymentId)[0];
  if (!p) throw new HttpError(404, 'not_found', 'Paiement introuvable / Payment not found');
  if (!['confirmed', 'rejected'].includes(decision)) throw new HttpError(400, 'validation', 'Décision invalide / Invalid decision');
  p.status = decision;
  p.decidedAt = new Date().toISOString();
  p.decidedBy = by;
  return store.save(PAYMENTS, p);
}
