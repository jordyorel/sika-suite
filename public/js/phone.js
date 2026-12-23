// The phone number that opens an account: country code, then the number (server: src/accounts.js).
import { t } from './core.js';
import { h, clear } from './ui.js';

const COUNTRIES = [
  ['242', 'Congo'], ['241', 'Gabon'], ['243', 'RD Congo'], ['237', 'Cameroun'], ['236', 'Centrafrique'], ['235', 'Tchad'], ['240', 'Guinée équ.'],
  ['225', 'Côte d’Ivoire'], ['221', 'Sénégal'], ['228', 'Togo'], ['229', 'Bénin'], ['223', 'Mali'], ['226', 'Burkina Faso'], ['224', 'Guinée'], ['227', 'Niger'],
  ['233', 'Ghana'], ['234', 'Nigeria'], ['212', 'Maroc'], ['33', 'France'], ['32', 'Belgique'], ['41', 'Suisse'], ['1', 'USA / Canada'],
];
const LAST = 'sika_country'; // the code used last on this device

const codeOf = (phone) => COUNTRIES.find(([c]) => phone.startsWith(`+${c}`))?.[0];
/** "+242065001122" → "+242 06 500 11 22" */
export function showPhone(phone) {
  const code = codeOf(phone || '');
  if (!code) return phone || '';
  const rest = phone.slice(code.length + 1);
  const m = code === '242' && /^(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(rest);
  return `+${code} ${m ? m.slice(1).join(' ') : rest.replace(/(\d{2})(?=\d)/g, '$1 ')}`;
}

/** Country code and number side by side. `value()` gives the international number ('' when empty). */
export function phoneInput(phone = '', { autocomplete = 'off' } = {}) {
  const code = codeOf(phone) || localStorage.getItem(LAST) || '242';
  const select = h('select', { 'aria-label': t('Indicatif du pays', 'Country code') }, ...COUNTRIES.map(([c, name]) => h('option', { value: c, selected: c === code }, `+${c} ${name}`)));
  const shown = h('span', { class: 'phone-code', 'aria-hidden': 'true' }, `+${code}`);
  select.addEventListener('change', () => { shown.textContent = `+${select.value}`; });
  const input = h('input', { type: 'tel', name: 'phone', inputmode: 'tel', autocomplete, required: true, value: codeOf(phone) ? showPhone(phone).split(' ').slice(1).join(' ') : '', placeholder: '06 500 00 00', 'aria-label': t('Numéro de téléphone', 'Phone number') });
  return {
    node: h('div', { class: 'phone-input' }, h('span', { class: 'phone-country' }, shown, select), input),
    input,
    value() {
      const typed = input.value.trim();
      const digits = typed.replace(/\D/g, '');
      if (!digits) return '';
      if (/^(\+|00)/.test(typed)) return `+${typed.startsWith('+') ? digits : digits.slice(2)}`;
      localStorage.setItem(LAST, select.value);
      return `+${select.value}${digits}`;
    },
  };
}

/** Sign-in field: the number, or the e-mail for an account made before numbers were used. */
export function loginInput() {
  const phone = phoneInput('', { autocomplete: 'username' });
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', 'aria-label': 'E-mail' });
  let byEmail = false;
  const node = h('div', { class: 'field login-field' });
  const draw = () => clear(node).append(
    h('span', { class: 'lbl' }, byEmail ? 'E-mail' : t('Numéro de téléphone', 'Phone number')),
    byEmail ? email : phone.node,
    h('button', { class: 'login-switch', type: 'button', onclick: () => { byEmail = !byEmail; draw(); (byEmail ? email : phone.input).focus(); } },
      byEmail ? t('Utiliser mon numéro de téléphone', 'Use my phone number') : t('Mon compte a été créé avec un e-mail', 'My account was made with an email')));
  draw();
  return { node, value: () => (byEmail ? email.value.trim() : phone.value()), focus: () => phone.input.focus() };
}
