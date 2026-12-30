// Who may open an account by themselves. Before the launch, nobody: whoever is interested writes to the Sika
// team on WhatsApp, and the team creates the account (Espace plateforme › Tarifs: « Inscriptions »).
// The server refuses the sign-up on its own (src/app.js); here we only offer the right door.
import { get, t } from './core.js';
import { h } from './ui.js';
import { showPhone } from './phone.js';

let known = null; // { open, whatsapp: the numbers of the team, the main one first }
/** What the server says now. Without an answer: on request, and no number to give. */
let asked = null; // one question for all the buttons of a page
export const signupInfo = () => {
  asked ||= get('/api/public/signup').then((info) => { known = info; return info; }).catch(() => known || { open: false, whatsapp: [] }).finally(() => { asked = null; });
  return asked;
};

/** WhatsApp with the message ready, the three things to fill in. */
export const whatsappLink = (number) => `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(t(
  'Bonjour, je souhaite inscrire mon établissement sur SIKA Suite.\nNom du lieu : \nType (restaurant, bar, lounge, boîte de nuit, hôtel, location de véhicules) : \nVille : ',
  'Hello, I would like to sign my venue up to SIKA Suite.\nName of the place: \nKind (restaurant, bar, lounge, nightclub, hotel, vehicle rental): \nCity: '))}`;

/** The way in for a new venue: the form when sign-ups are open, else WhatsApp, else the page that explains. */
export function signupLink(props = {}, { open = t('Créer un compte', 'Create an account'), onLeave } = {}) {
  const a = h('a', { ...props, href: '#/register', onclick: (e) => { if (onLeave && !a.target) onLeave(e); } });
  const draw = (info) => {
    const direct = !info?.open && info?.whatsapp[0];
    a.textContent = info?.open ? open : direct ? t('Nous contacter sur WhatsApp', 'Contact us on WhatsApp') : t('Nous contacter', 'Contact us');
    a.setAttribute('href', direct ? whatsappLink(direct) : '#/register');
    if (direct) { a.target = '_blank'; a.rel = 'noopener'; } else { a.removeAttribute('target'); a.removeAttribute('rel'); }
  };
  draw(known);
  signupInfo().then(draw);
  return a;
}

/** The second number, under the main button: a quiet link, absent when there is none or when sign-ups are open. */
export function secondNumber() {
  const line = h('p', { class: 'signup-second', hidden: true });
  const draw = (info) => {
    const number = !info?.open && info?.whatsapp[1];
    line.hidden = !number;
    line.replaceChildren(...(number ? [t('ou au ', 'or on '), h('a', { href: whatsappLink(number), target: '_blank', rel: 'noopener' }, showPhone(number))] : []));
  };
  draw(known);
  signupInfo().then(draw);
  return line;
}
