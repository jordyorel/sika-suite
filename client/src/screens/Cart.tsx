import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ApiError, errorText, isOffline, request } from '../lib/api';
import { enc, fmtMoney, randomKey, removeKey, t, writeJson } from '../lib/core';
import { fmtKm } from '../lib/maps';
import { drinksOnly, isDrink, tableLabel } from '../lib/order';
import type { Order, PayId, Product, Provider } from '../lib/types';
import { forgetVisit } from '../lib/visit';
import { TopBar, payName, useGuest, type GuestCtx } from '../guest';
import { Empty, Icon, Notice, PayLogo, RouteLink, Stepper, toast } from '../ui';
import { AddressSheet } from './Address';
import { ModeInfo, ModeTiles } from './Modes';
import { SentOrders } from './Orders';

/** How this order can be paid: counter first when allowed, then the venue's mobile money. */
function payOptions(g: GuestCtx) {
  const { mode, info, online, menu, cart } = g;
  const offered = menu.payments || {};
  const allowCounter = mode === 'table' || (mode === 'takeaway' && !!info.payOnPickup) || !online;
  const choices: PayId[] = [...(allowCounter ? ['counter' as const] : []), ...(['mtn', 'airtel'] as const).filter((k) => offered[k])];
  return { allowCounter, choices, pay: cart.pay && choices.includes(cart.pay) ? cart.pay : choices[0] || 'counter' };
}

/** The delivery address: empty (tap to choose) or the chosen place and landmark. */
function AddressCard({ optional, onPick }: { optional: boolean; onPick: () => void }) {
  const { cart } = useGuest();
  return (
    <button className="card addr" type="button" onClick={onPick}>
      <span className="ico v"><Icon name="pin" /></span>
      {cart.loc
        ? <span className="grow"><b>{cart.locLabel || t('Point choisi sur la carte', 'Point chosen on the map')}</b>{cart.landmark ? <small>{cart.landmark}</small> : null}</span>
        : <span className="grow"><b>{t('Choisir l’adresse de livraison', 'Choose the delivery address')}</b><small>{optional ? t('Sur la carte : le livreur vous trouve sans appeler.', 'On the map: the rider finds you without calling.') : t('Sur la carte, comme sur les applis de livraison.', 'On the map, like delivery apps.')}</small></span>}
      {cart.loc ? <em>{t('Modifier', 'Change')}</em> : <Icon name="next" size={18} />}
    </button>
  );
}

/** Distance, fee and time to the chosen address, or why it cannot be delivered. */
function QuoteLine() {
  const { quote: q, info, menu } = useGuest();
  if (!q) return null;
  const name = menu.company.name;
  if (q.out) {
    return <div className="notice err" role="alert"><Icon name="pin" /><div><b>{t(`Trop loin : ~${fmtKm(q.km)}`, `Too far: ~${fmtKm(q.km)}`)}</b><br />
      {t(`${name} livre jusqu’à ${fmtKm(q.maxKm)}. Choisissez une autre adresse, ou « Je passe la chercher ».`, `${name} delivers up to ${fmtKm(q.maxKm)}. Choose another address, or “I’ll pick it up”.`)}</div></div>;
  }
  const min = (info.prepMinutes || 0) + (q.minutes || 0);
  return <div className="card quote"><span className="ico"><Icon name="scooter" size={22} /></span><span className="grow"><b>{t('Livraison', 'Delivery')} · {q.fee ? fmtMoney(q.fee) : t('offerte', 'free')}</b>
    <small>{[`~${fmtKm(q.km)}`, min ? t(`arrivée en ~${min} min`, `arrives in ~${min} min`) : ''].filter(Boolean).join(' · ')}</small></span></div>;
}

function Where({ onPick }: { onPick: () => void }) {
  const g = useGuest();
  const { mode, online, info, menu, cart } = g;
  if (!g.modeOpen(mode)) return <ModeInfo />;
  if (mode === 'takeaway') {
    return <div className="card pickup"><span className="ico"><Icon name="bag" /></span><div className="grow">
      <b>{online ? t(`Vous passez la chercher chez ${menu.company.name}`, `You pick it up at ${menu.company.name}`) : t('Emballée pour emporter', 'Packed to take away')}</b>
      <small>{online ? [menu.company.address, t(`prête en ~${info.prepMinutes} min`, `ready in ~${info.prepMinutes} min`)].filter(Boolean).join(' · ')
        : t('Nous vous la remettons au comptoir dès qu’elle est prête : suivez-la sur cette page.', 'We hand it to you at the counter as soon as it is ready: follow it on this page.')}</small>
      {online ? <RouteLink point={menu.company.location} className="chip" /> : null}</div></div>;
  }
  if (mode !== 'delivery') return null;
  return <>
    <h2 className="sec">{t('Où livrer ?', 'Where to deliver?')}</h2>
    <AddressCard optional={!g.byDistance} onPick={onPick} />
    {g.byDistance ? <QuoteLine /> : <>
      <div className="card"><p className="muted">{t('Votre quartier (pour le prix de la livraison)', 'Your area (for the delivery fee)')}</p>
        <div className="zones" role="radiogroup" aria-label={t('Zone de livraison', 'Delivery area')}>{g.zones.map((z) => (
          <button key={z.id} type="button" role="radio" aria-checked={g.zoneId === z.id} onClick={() => g.update({ zoneId: z.id })}>
            <b>{z.name}</b><small>{[z.fee ? fmtMoney(z.fee) : t('Offerte', 'Free'), z.minutes ? `~${(info.prepMinutes || 0) + z.minutes} min` : ''].filter(Boolean).join(' · ')}</small>
          </button>))}</div></div>
      {!cart.loc ? <div className="card"><label className="lab">{t('Ou écrivez votre adresse', 'Or write your address')}
        <textarea className="field" rows={2} maxLength={300} value={cart.address || ''} onChange={(e) => g.update({ address: e.target.value })}
          placeholder={t('Quartier, rue, point de repère (ex. derrière la pharmacie du rond-point, portail bleu)…', 'Area, street, landmark (e.g. behind the pharmacy at the roundabout, blue gate)…')} /></label></div> : null}
    </>}
  </>;
}

/** "Avec ça ?": best sellers with a photo, chosen once when the cart opens so each stays in its place. */
function Extras({ list }: { list: Product[] }) {
  const g = useGuest();
  const rail = useRef<HTMLDivElement>(null);
  if (!g.venueOpen || list.length < 2) return null;
  const add = (p: Product) => {
    const top = rail.current!.getBoundingClientRect().top;
    flushSync(() => g.add(p.id));
    toast(`${p.name} ${t('ajouté', 'added')}`);
    // The cart above grows, but the rail stays under the finger.
    if (rail.current) window.scrollBy({ top: rail.current.getBoundingClientRect().top - top, behavior: 'instant' });
  };
  return <section>
    <h2 className="sec">{t('Avec ça ?', 'Anything else?')}</h2>
    <div className="hs" ref={rail}>{list.map((p) => {
      const n = g.qtyOf(p.id);
      return <button key={p.id} className={`sug${n ? ' in' : ''}`} type="button" aria-label={`${t('Ajouter', 'Add')} ${p.name}${n ? ` · ${t(`${n} dans le panier`, `${n} in the cart`)}` : ''}`} onClick={() => add(p)}>
        <span className="ph"><img src={p.photo!} alt="" />{n ? <span className="tag rank">{t(`${n} au panier`, `${n} in cart`)}</span> : null}</span>
        <b>{p.name}</b>
        <span className="foot"><span className="price">{fmtMoney(p.price)}</span><span className="plus"><Icon name="plus" size={16} /></span></span>
      </button>;
    })}</div>
  </section>;
}

function Contact() {
  const g = useGuest();
  const { cart, contactNeeded, menu } = g;
  const optional = <span className="muted"> · {t('facultatif', 'optional')}</span>;
  if (!(contactNeeded || cart.name || cart.phone || cart.showName)) {
    // At the table the name is optional: one line, opened on demand.
    return <button className="card addr" type="button" onClick={() => { flushSync(() => g.update({ showName: true })); document.getElementById('name')?.focus(); }}>
      <span className="ico"><Icon name="user" /></span><span className="grow"><b>{t('Ajouter votre prénom', 'Add your name')}</b><small>{t('Facultatif · pour que le serveur vous trouve', 'Optional · so the waiter finds you')}</small></span><Icon name="next" size={18} /></button>;
  }
  return <div className="card form">
    <h3>{contactNeeded ? t('Vos coordonnées', 'Your details') : t('Votre prénom', 'Your name')}{contactNeeded ? null : optional}</h3>
    <label className="lab">{t('Prénom', 'First name')}<input id="name" className="field" maxLength={60} autoComplete="given-name" placeholder={t('Votre prénom', 'Your first name')} value={cart.name || ''} onChange={(e) => g.update({ name: e.target.value })} /></label>
    {contactNeeded || g.away || menu.collectCustomers ? <label className="lab"><span>{contactNeeded ? t('Téléphone (pour vous joindre)', 'Phone (to reach you)') : t('Téléphone', 'Phone')}{contactNeeded ? null : optional}</span>
      <input className="field" type="tel" inputMode="tel" maxLength={20} autoComplete="tel" placeholder={t('Ex. 06 444 22 11', 'E.g. 06 444 22 11')} value={cart.phone || ''} onChange={(e) => g.update({ phone: e.target.value })} /></label> : null}
    {menu.collectCustomers ? <label className="chk"><input type="checkbox" checked={!!cart.sms} onChange={(e) => g.update({ sms: e.target.checked })} />
      <span>{t(`J’accepte de recevoir les offres de ${menu.company.name} par SMS. Je peux arrêter à tout moment en répondant STOP.`, `I agree to receive offers from ${menu.company.name} by SMS. I can stop at any time by replying STOP.`)}</span></label> : null}
  </div>;
}

function Payment() {
  const g = useGuest();
  const { mode, online, menu } = g;
  const { allowCounter, choices, pay } = payOptions(g);
  const title = (k: PayId) => (k !== 'counter' ? payName(k) : mode !== 'takeaway' ? t('Payer sur place', 'Pay at the venue') : online ? t('Payer au retrait', 'Pay on pickup') : t('Au comptoir', 'At the counter'));
  // A delivery paid at the till is cooked once paid: nobody leaves without paying.
  const hint = pay !== 'counter' ? t(`Directement sur le compte de ${menu.payments?.[pay as Provider]?.name}.`, `Straight into ${menu.payments?.[pay as Provider]?.name}’s account.`)
    : mode === 'delivery' ? t('À la caisse avant de partir : la préparation commence dès que c’est réglé.', 'At the till before you leave: preparation starts once it is paid.')
      : mode === 'takeaway' ? t('Espèces ou mobile money au moment de récupérer votre commande.', 'Cash or mobile money when you collect your order.')
        : drinksOnly(menu) ? t('Espèces, carte ou mobile money, auprès du serveur.', 'Cash, card or mobile money, with your waiter.') : t('Espèces, carte ou mobile money, après le repas.', 'Cash, card or mobile money, after your meal.');
  return <div className="card">
    <h3>{t('Paiement', 'Payment')}</h3>
    {g.away && !allowCounter ? <p className="lockline"><Icon name="lock" size={18} /><span>{t('Paiement d’avance : votre commande part en préparation dès que l’établissement a reçu votre paiement.', 'Paid in advance: your order is prepared as soon as the venue has received your payment.')}</span></p> : null}
    {choices.length ? <>
      <div className={`pays n${choices.length}`} role="radiogroup" aria-label={t('Mode de paiement', 'Payment method')}>{choices.map((k) => (
        <button key={k} className="pay" type="button" role="radio" aria-checked={k === pay} onClick={() => g.update({ pay: k })}><span className="ck"><Icon name="check" size={13} /></span><PayLogo id={k} />{title(k)}</button>))}</div>
      <p className="muted payhint">{hint}</p>
    </> : <Notice>{t('Aucun moyen de paiement n’est disponible pour ce mode.', 'No payment method is available for this order type.')}</Notice>}
  </div>;
}

/** "Delivery · ~2,4 km   1 500 F" in the order summary. */
function deliveryLine(g: GuestCtx): [string, string] {
  const free = t('Offerte', 'Free');
  const label = t('Livraison', 'Delivery');
  if (g.byDistance) {
    const q = g.quote;
    return [`${label}${q ? ` · ~${fmtKm(q.km)}` : ''}`, !q ? t('placez le point', 'place the pin') : q.out ? t('hors zone', 'out of range') : g.fee ? fmtMoney(g.fee) : free];
  }
  return [`${label}${g.zone ? ` · ${g.zone.name}` : ''}`, g.zone ? (g.fee ? fmtMoney(g.fee) : free) : t('choisissez une zone', 'pick an area')];
}

export function CartScreen() {
  const g = useGuest();
  const { cart, mode, menu, online, info, away, go } = g;
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent] = useState(g.recentOrders);
  const [extras] = useState(() => {
    const inCart = new Set(cart.lines.map((l) => l.productId));
    return [...g.popular.filter((p) => !inCart.has(p.id)), ...g.popular.filter((p) => inCart.has(p.id))].slice(0, 6);
  });
  const sentSection = sent.length ? <><h2 className="sec">{t('Commandes déjà envoyées', 'Orders already sent')}</h2><SentOrders list={sent} /></> : null;

  if (!cart.lines.length) {
    return <div className="page"><TopBar title={t('Mon panier', 'My cart')} withCart={false} />
      <main className="body">
        <Empty icon="cart"><p>{sent.length ? t('Votre panier est vide : vos commandes sont parties.', 'Your cart is empty: your orders have been sent.') : t('Votre panier est vide.', 'Your cart is empty.')}</p></Empty>
        {sentSection}
        <button className="b3 w" type="button" onClick={() => go()}>{sent.length ? t('Commander autre chose', 'Order something else') : t('Voir la carte', 'See the menu')}</button>
      </main></div>;
  }

  const { choices, pay } = payOptions(g);
  const total = g.total + g.fee;
  const minOrder = online || mode === 'delivery' ? info.minOrder || 0 : 0;
  const below = g.total < minOrder;
  const tooFar = mode === 'delivery' && !!g.quote?.out;
  const dl = deliveryLine(g);

  async function submit() {
    // Checked here so the guest sees what is missing, before the server says it.
    const place = ((cart.loc ? cart.landmark : cart.address) || '').trim();
    const name = (cart.name || '').trim();
    const phone = (cart.phone || '').trim();
    if (away) {
      const miss: string[] = [];
      if (g.contactNeeded && name.length < 2) miss.push(t('votre prénom', 'your first name'));
      if (g.contactNeeded && phone.replace(/\D/g, '').length < 6) miss.push(t('votre téléphone', 'your phone'));
      if (mode === 'delivery') {
        if (g.byDistance && !cart.loc) { toast(t('Choisissez l’adresse de livraison sur la carte.', 'Choose the delivery address on the map.'), 'err'); return; }
        if (!g.byDistance && !g.zone) miss.push(t('la zone de livraison', 'the delivery area'));
        if (place.length < 5 && !(cart.loc && (cart.locLabel || '').length >= 3)) miss.push(g.byDistance ? t('un repère pour le livreur', 'a landmark for the rider') : t('l’adresse', 'the address'));
      }
      if (miss.length) { toast(t(`Il manque ${miss.join(', ')}.`, `Missing: ${miss.join(', ')}.`), 'err'); return; }
    }
    setSending(true);
    // The same key is reused if the first attempt failed on the network: no duplicate order.
    let clientKey = randomKey();
    try { clientKey = localStorage.getItem(g.keys.pending) || clientKey; localStorage.setItem(g.keys.pending, clientKey); } catch { /* storage disabled */ }
    const { tableId, pass, cid } = g.route;
    const items = cart.lines.map((l) => ({ productId: l.productId, qty: l.qty, note: l.note }));
    const body = away
      ? { mode, clientKey, ...(online ? {} : { tableId, visit: pass }), payment: pay, items, customer: { name, phone, smsConsent: !!cart.sms },
        ...(mode === 'delivery' ? { delivery: { ...(g.byDistance ? {} : { zoneId: g.zoneId }), address: place, ...(cart.loc ? { location: cart.loc, label: cart.locLabel || '' } : {}) } } : {}) }
      : { tableId, visit: pass, clientKey, customerName: name, payment: pay, items, ...(menu.collectCustomers && phone ? { customer: { phone, smsConsent: !!cart.sms } } : {}) };
    try {
      const r = await request<{ trackingKey: string; number: string; tableName: string | null; batch: Order }>(`${g.api}/order`, { body });
      const list = g.myOrders().filter((o) => o.key !== r.trackingKey);
      list.unshift({ key: r.trackingKey, number: r.number, tableName: r.tableName, mode: r.batch.mode, at: r.batch.createdAt, total: r.batch.total });
      writeJson(g.keys.orders, list.slice(0, 20));
      g.update({ lines: [] });
      location.hash = `${g.home}/suivi/${enc(r.trackingKey)}?new=1`;
    } catch (err) {
      if (isOffline(err)) toast(t('Connexion perdue. Réessayez : votre commande ne sera pas envoyée deux fois.', 'Connection lost. Try again: your order will not be sent twice.'), 'err');
      else {
        removeKey(g.keys.pending);
        toast(errorText(err), 'err');
        // The scan is too old: the cart is kept, the page starts again as from elsewhere.
        if (err instanceof ApiError && err.code === 'not_on_site') { forgetVisit(cid); g.onPassLost(); return; }
      }
      setSending(false);
    }
  }

  return (
    <div className="page">
      <TopBar title={t('Mon panier', 'My cart')} withCart={false} />
      <main className="body withbar">
        {g.venueOpen || online ? <><h2 className="sec first">{t('Comment souhaitez-vous commander ?', 'How would you like to order?')}</h2><ModeTiles /><Where onPick={() => setPicking(true)} /></> : null}

        <h2 className="sec">{t('Votre commande', 'Your order')}{mode === 'table' && menu.table ? <span className="tag">{tableLabel(menu.table.name)}</span> : null}</h2>
        <div className="card list">
          {cart.lines.map((l, idx) => {
            const p = g.productById.get(l.productId)!;
            return <div key={`${l.productId}|${l.note}`} className="ui">
              <span className="ph">{p.photo ? <img src={p.photo} alt="" /> : <Icon name={isDrink(p) ? 'bar' : 'dish'} />}</span>
              <div className="grow"><b>{p.name}</b>{l.note ? <small>{l.note}</small> : null}<span className="price">{fmtMoney(l.qty * p.price)}</span></div>
              <Stepper qty={l.qty} minusLabel={l.qty <= 1 ? t('Retirer', 'Remove') : t('Diminuer', 'Decrease')} plusLabel={t('Augmenter', 'Increase')} onMinus={() => g.setQty(idx, l.qty - 1)} onPlus={() => g.setQty(idx, l.qty + 1)} />
            </div>;
          })}
          <button className="more" type="button" onClick={() => go()}><Icon name="plus" size={18} />{drinksOnly(menu) ? t('Ajouter autre chose', 'Add something else') : t('Ajouter d’autres plats', 'Add more dishes')}</button>
        </div>
        <Extras list={extras} />
        <Contact />
        <Payment />
        <div className="card">
          <div className="line muted"><span>{t(`Sous-total · ${g.count} article${g.count > 1 ? 's' : ''}`, `Subtotal · ${g.count} item${g.count > 1 ? 's' : ''}`)}</span><span>{fmtMoney(g.total)}</span></div>
          {mode === 'delivery' ? <div className="line muted"><span>{dl[0]}</span><span>{dl[1]}</span></div> : null}
          <div className="line total"><span>Total</span><span>{fmtMoney(total)}</span></div>
        </div>
        {below ? <Notice>{t(`Minimum de commande : ${fmtMoney(minOrder)}. Ajoutez encore ${fmtMoney(minOrder - g.total)}.`, `Minimum order: ${fmtMoney(minOrder)}. Add ${fmtMoney(minOrder - g.total)} more.`)}</Notice> : null}
        {!g.venueOpen ? <Notice>{online ? t('L’établissement est fermé : la commande ouvrira avec lui.', 'The venue is closed: ordering opens with it.') : t('La commande en ligne est fermée pour le moment.', 'Online ordering is closed right now.')}</Notice> : null}
        {sentSection}
      </main>
      <div className="bar">
        <div className="bar-l"><span className="tot">{fmtMoney(total)}</span></div>
        <button className="b3" type="button" disabled={sending || !g.canOrder || below || !choices.length || tooFar} onClick={submit}>{away && pay !== 'counter' ? t('Commander et payer', 'Order and pay') : t('Envoyer ma commande', 'Send my order')}</button>
      </div>
      {picking ? <AddressSheet onClose={() => setPicking(false)}
        onConfirm={(a) => { setPicking(false); g.update({ loc: { lat: a.lat, lng: a.lng }, locLabel: a.label, landmark: a.landmark, address: '' }); }} /> : null}
    </div>
  );
}
