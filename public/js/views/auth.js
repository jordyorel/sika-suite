// Sign in and account creation (establishment + owner). The owner picks the kind of place first.
import { state, post, setToken, setLang, t, fieldErrorText } from '../core.js';
import { phoneInput, loginInput } from '../phone.js';
import { secondNumber, signupInfo, signupLink } from '../signup.js';
import { h, icon, clear, langSwitch, toast, sikaBrand } from '../ui.js';

// Kinds of places (mirrors ESTABLISHMENT_TYPES in src/app.js).
const TYPES = [
  { id: 'restaurant', icon: 'cake', fr: 'Restaurant', en: 'Restaurant', d: 'Carte, tables, cuisine, caisse', dEn: 'Menu, tables, kitchen, cashier' },
  { id: 'bar', icon: 'bar', fr: 'Bar', en: 'Bar', d: 'Boissons, consommations, caisse', dEn: 'Drinks, tabs, cashier' },
  { id: 'lounge', icon: 'cocktail', fr: 'Lounge bar', en: 'Lounge bar', d: 'Cocktails, bouteilles, VIP', dEn: 'Cocktails, bottles, VIP' },
  { id: 'nightclub', icon: 'star', fr: 'Boîte de nuit', en: 'Nightclub', d: 'Bouteilles, tables VIP, soirées', dEn: 'Bottles, VIP tables, events' },
  { id: 'hotel', icon: 'bed', fr: 'Hôtel', en: 'Hotel', d: 'Chambres, planning, réservations, ménage', dEn: 'Rooms, planning, bookings, housekeeping' },
];

export async function renderAuth(root, mode, { go, rerender }) {
  const isRegister = mode === 'register';
  if (isRegister) {
    const info = await signupInfo();
    if (!location.hash.startsWith('#/register')) return; // gone elsewhere meanwhile
    if (!info.open) { onRequest(root, info.whatsapp.length > 0, rerender); return; }
  }
  const alert = h('div', { class: 'alert hidden', role: 'alert' });
  const showError = (msg) => { alert.textContent = msg; alert.classList.remove('hidden'); };
  const submit = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'submit' }, isRegister ? t('Créer mon espace', 'Create my workspace') : t('Se connecter', 'Sign in'));

  const fieldRow = (label, input, extra = {}) => h('label', { class: 'field', ...extra }, h('span', { class: 'lbl' }, label), input);
  const inputs = {};
  const text = (name, type, label, opts = {}) => {
    const el = h('input', { name, type, autocomplete: opts.autocomplete || 'off', required: true, ...(opts.attrs || {}) });
    inputs[name] = el;
    return fieldRow(label, el, opts.wide ? { style: { gridColumn: '1 / -1' } } : {});
  };

  const form = h('form', { class: 'stack', novalidate: true });
  let typeChoice = null;
  const phone = isRegister ? phoneInput('', { autocomplete: 'tel' }) : null;
  const login = isRegister ? null : loginInput();

  if (isRegister) {
    const pick = h('div', { class: 'module-pick type-pick', role: 'radiogroup' }, ...TYPES.map((m) => {
      const rb = h('input', { type: 'radio', name: 'establishmentType', value: m.id, onchange: () => { typeChoice = m.id; } });
      return h('label', {}, rb, h('span', { class: 'type-ico' }, icon(m.icon)), h('b', {}, t(m.fr, m.en)), h('small', {}, t(m.d, m.dEn)));
    }));
    const currency = h('select', { name: 'currency' },
      ...['XOF', 'XAF', 'GNF', 'CDF', 'MAD', 'NGN', 'GHS', 'KES', 'ZAR', 'EUR', 'USD'].map((c) => h('option', { value: c }, c)));
    currency.value = 'XOF';
    inputs.currency = currency;
    form.append(
      h('span', { class: 'lbl', style: { fontWeight: '650', fontSize: '.88rem' } }, t('Votre établissement est…', 'Your place is…')),
      pick,
      h('div', { class: 'form-grid' },
        text('companyName', 'text', t('Nom de l’établissement', 'Name of your place'), { wide: true, autocomplete: 'organization' }),
        text('name', 'text', t('Votre nom complet', 'Your full name'), { autocomplete: 'name' }),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Votre téléphone', 'Your phone')), phone.node),
        text('password', 'password', t('Mot de passe (8 caractères min.)', 'Password (8 characters min.)'), { autocomplete: 'new-password', wide: true }),
        fieldRow(t('Devise', 'Currency'), currency),
        fieldRow(t('Langue par défaut', 'Default language'), h('select', { name: 'language' }, h('option', { value: 'fr' }, 'Français'), h('option', { value: 'en' }, 'English')))));
    inputs.language = form.querySelector('select[name="language"]');
  } else {
    form.append(
      login.node,
      text('password', 'password', t('Mot de passe', 'Password'), { autocomplete: 'current-password' }));
  }
  form.append(alert, submit);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alert.classList.add('hidden');
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = t('Patientez…', 'Please wait…');
    try {
      let res;
      if (isRegister) {
        if (!typeChoice) throw new Error(t('Choisissez le type de votre établissement.', 'Choose the kind of place you run.'));
        res = await post('/api/auth/register', {
          companyName: inputs.companyName.value.trim(),
          name: inputs.name.value.trim(),
          phone: phone.value(),
          password: inputs.password.value,
          currency: inputs.currency.value,
          language: inputs.language.value,
          establishmentType: typeChoice,
        });
        setLang(inputs.language.value);
        toast(t('Bienvenue sur SIKA SUITE !', 'Welcome to SIKA SUITE!'));
      } else {
        res = await post('/api/auth/login', { phone: login.value(), password: inputs.password.value });
      }
      setToken(res.token);
      state.meta = null;
      go('/app');
    } catch (err) {
      if (err.details?.fields) {
        const names = fieldErrorText()(err.details.fields);
        showError(`${err.message} — ${Object.entries(names).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
      } else showError(err.message || t('Une erreur est survenue', 'Something went wrong'));
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  });

  const side = h('aside', { class: 'auth-side' },
    sikaBrand('#/', 'on-dark'),
    h('div', {},
      h('h2', {}, isRegister ? t('Votre espace est prêt en deux minutes', 'Your workspace is ready in two minutes') : t('Content de vous revoir', 'Good to see you again')),
      h('ul', {},
        h('li', {}, t('Espace privé et sécurisé pour votre établissement', 'A private, secure space for your venue')),
        h('li', {}, t('Rôles et accès pour chaque membre de l’équipe', 'Roles and access for every team member')),
        h('li', {}, t('Données isolées par établissement, mots de passe hachés', 'Data isolated per venue, hashed passwords')))),
    h('small', {}, t('© SIKA SUITE', '© SIKA SUITE')));

  const switcher = h('p', { class: 'auth-switch' },
    isRegister ? t('Vous avez déjà un compte ? ', 'Already have an account? ') : t('Pas encore de compte ? ', 'No account yet? '),
    isRegister ? h('a', { href: '#/login', style: { fontWeight: '700' } }, t('Se connecter', 'Sign in')) : signupLink({ style: { fontWeight: '700' } }),
    isRegister ? null : h('a', { class: 'auth-screen', href: '#/ecran' }, icon('mobile'), h('span', {}, h('b', {}, t('Installer un écran de service', 'Set up a service screen')), h('small', {}, t('Sur le POS des serveurs, du bar ou de la cuisine', 'On the POS of the waiters, the bar or the kitchen')))));

  const box = h('div', { class: 'auth-box' },
    h('div', { class: 'gap', style: { justifyContent: 'space-between', marginBottom: '1.2rem' } },
      sikaBrand('#/'),
      langSwitch((code) => { setLang(code); rerender(); })),
    h('h1', { style: { fontSize: '1.8rem' } }, isRegister ? t('Créer le compte de votre établissement', 'Create your venue account') : t('Connexion', 'Sign in')),
    h('p', { class: 'muted', style: { marginBottom: '1.4rem' } }, isRegister
      ? t('Vous deviendrez propriétaire de l’espace et pourrez inviter votre équipe.', 'You will own the workspace and can invite your team.')
      : t('Accédez à votre espace SIKA SUITE.', 'Access your SIKA SUITE workspace.')),
    form,
    switcher);

  clear(root).append(h('div', { class: 'auth-page' }, side, h('main', { class: 'auth-main' }, box)));
  setTimeout(() => form.querySelector('input')?.focus(), 30);
}

/** Sign-ups on request: two sentences, and the way to reach the team. */
function onRequest(root, whatsapp, rerender) {
  clear(root).append(h('div', { class: 'auth-page' },
    h('aside', { class: 'auth-side' }, sikaBrand('#/', 'on-dark'),
      h('div', {}, h('h2', {}, t('Votre espace, préparé avec vous', 'Your workspace, set up with you'))), h('small', {}, '© SIKA SUITE')),
    h('main', { class: 'auth-main' }, h('div', { class: 'auth-box' },
      h('div', { class: 'gap', style: { justifyContent: 'space-between', marginBottom: '1.2rem' } }, sikaBrand('#/'), langSwitch((code) => { setLang(code); rerender(); })),
      h('h1', { style: { fontSize: '1.8rem' } }, t('Inscrire votre établissement', 'Sign your venue up')),
      h('p', { class: 'muted', style: { marginBottom: '1.4rem' } }, whatsapp
        ? t('SIKA Suite n’est pas encore ouvert à tous. Écrivez-nous sur WhatsApp : nous créons votre compte avec vous.', 'SIKA Suite is not open to everyone yet. Write to us on WhatsApp: we set your account up with you.')
        : t('SIKA Suite n’est pas encore ouvert à tous. Les inscriptions se font pour l’instant avec l’équipe SIKA.', 'SIKA Suite is not open to everyone yet. For now, accounts are opened with the SIKA team.')),
      whatsapp ? signupLink({ class: 'btn btn-primary btn-lg btn-block' }) : null, secondNumber(),
      h('p', { class: 'auth-switch' }, t('Vous avez déjà un compte ? ', 'Already have an account? '), h('a', { href: '#/login', style: { fontWeight: '700' } }, t('Se connecter', 'Sign in')))))));
}
