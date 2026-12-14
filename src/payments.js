// Mobile money (pilot): the guest pays the venue's own merchant account directly, by USSD.
// Nothing goes through the platform; the cashier checks the operator SMS and confirms.
// Default USSD shortcuts for Congo-Brazzaville, TO CONFIRM with each operator; editable per venue.
export const MOBILE_MONEY = {
  mtn: { label: 'MTN MoMo', ussd: '*105#' },
  airtel: { label: 'Airtel Money', ussd: '*128#' },
};
export const mobileMoneyOf = (c) => Object.fromEntries(Object.entries(MOBILE_MONEY).map(([k, d]) => {
  const m = c.mobileMoney?.[k] || {};
  return [k, { enabled: !!m.enabled && !!m.merchant, merchant: m.merchant || '', name: m.name || '', ussd: m.ussd || d.ussd }];
}));
