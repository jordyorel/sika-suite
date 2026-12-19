import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText, lostText, request } from '../lib/api';
import { enc, fmtMoney, fmtTime, t, telHref, type Pair } from '../lib/core';
import { fmtKm, markerEl, newMap, type GlMap, type GlMarker } from '../lib/maps';
import { ITEM_STATUS, STATUS_TEXT, STEPS, forPrep, isDrink, placeLabel, stationsOf, stepIndex, tableLabel, drinksOnly } from '../lib/order';
import type { Order, OrderDelivery, PayId, Refund } from '../lib/types';
import { TopBar, VenueLogo, useGuest } from '../guest';
import { Empty, Icon, LangSwitch, Loading, Notice, PayLogo, RouteLink, Sheet, Stars, toast } from '../ui';

const FALLBACK_POLL_MS = 15_000; // only used when the live stream is unavailable
const OVER = ['served', 'delivered'];
const momoOpen = (o: Order) => !!o.payment.provider && o.payment.status !== 'confirmed' && !o.payment.paid;
const isFinal = (o: Order) => o.status === 'cancelled' || (OVER.includes(o.status) && !momoOpen(o));

/** The order, kept up to date: the server pushes each change; a slow poll only runs while the stream is down. */
function useLiveOrder(url: string) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const live = useRef({ show: (_: Order) => {}, refresh: () => {} });
  useEffect(() => {
    let finished = false;
    let source: EventSource | null = null;
    let poll = 0;
    let retry = 0;
    const stop = () => { source?.close(); source = null; clearInterval(poll); poll = 0; clearTimeout(retry); };
    const show = (o: Order) => { setOrder(o); setError(''); if (isFinal(o)) { finished = true; stop(); } };
    const refresh = async () => {
      if (finished) return;
      try { const o = await request<Order>(url, { fallback: t('Commande introuvable', 'Order not found') }); if (!finished) show(o); } catch (err) { if (!finished) setError(errorText(err)); }
    };
    const start = () => {
      if (finished || source || typeof EventSource === 'undefined') return;
      const es = new EventSource(`${url}/events`);
      source = es;
      es.addEventListener('order', (e) => { try { show(JSON.parse((e as MessageEvent).data)); } catch { /* ignore a bad frame */ } });
      es.onopen = () => { clearInterval(poll); poll = 0; };
      es.onerror = () => {
        if (finished) return;
        if (es.readyState === EventSource.CLOSED) { source = null; clearTimeout(retry); retry = window.setTimeout(start, 3000); }
        if (!poll) poll = window.setInterval(refresh, FALLBACK_POLL_MS);
      };
    };
    live.current = { show, refresh };
    refresh().then(start);
    // Refresh at once when the guest comes back to the page (phone unlocked, tab switched).
    const onVisible = () => { if (document.visibilityState === 'visible') { refresh(); start(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { finished = true; stop(); document.removeEventListener('visibilitychange', onVisible); };
  }, [url]);
  return { order, error, show: (o: Order) => live.current.show(o), refresh: () => live.current.refresh() };
}

/** The rider coming, on a map: their position (sent every 10 s, only during this run) and the guest's pin. */
function RiderMap({ d, onFail }: { d: OrderDelivery; onFail: () => void }) {
  const canvas = useRef<HTMLDivElement>(null);
  const held = useRef<{ map?: GlMap; rider?: GlMarker }>({});
  const now = useRef(d);
  now.current = d;
  const at = d.riderAt!;
  const fit = () => {
    const { riderAt, location } = now.current;
    const map = held.current.map;
    if (!map || !riderAt) return;
    if (!location) { map.jumpTo({ center: [riderAt.lng, riderAt.lat], zoom: 15 }); return; }
    map.fitBounds([[Math.min(riderAt.lng, location.lng), Math.min(riderAt.lat, location.lat)], [Math.max(riderAt.lng, location.lng), Math.max(riderAt.lat, location.lat)]], { padding: { top: 84, bottom: 70, left: 56, right: 56 }, maxZoom: 16, duration: 600 });
  };
  useEffect(() => {
    let left = false;
    let ro: ResizeObserver | null = null;
    newMap(canvas.current!, { center: at, zoom: 14 }).then(({ ml, map }) => {
      if (left) { map.remove(); return; }
      const scooter = document.getElementById('rider-ico')!.innerHTML;
      held.current = { map, rider: new ml.Marker({ element: markerEl('rider-pin', scooter) }).setLngLat([at.lng, at.lat]).addTo(map) };
      if (d.location) new ml.Marker({ element: markerEl('home-pin') }).setLngLat([d.location.lng, d.location.lat]).addTo(map);
      ro = new ResizeObserver(() => map.resize());
      ro.observe(canvas.current!);
      map.on('load', fit);
    }).catch(() => { if (!left) onFail(); });
    return () => { left = true; ro?.disconnect(); held.current.map?.remove(); held.current = {}; };
    // eslint-disable-next-line
  }, []);
  useEffect(() => {
    held.current.rider?.setLngLat([at.lng, at.lat]);
    // Keep both in view when the rider leaves the visible area.
    if (held.current.map && !held.current.map.getBounds().contains([at.lng, at.lat])) fit();
    // eslint-disable-next-line
  }, [at.lat, at.lng]);
  return <><div className="canvas" ref={canvas} /><span id="rider-ico" hidden><Icon name="scooter" size={22} /></span></>;
}

const REFUND_WHY: Record<string, Pair> = {
  dish_unavailable: ['un plat n’est plus disponible', 'a dish is no longer available'],
  no_rider: ['aucun livreur n’est disponible', 'no rider is available'],
  unreachable: ['nous n’avons pas pu vous joindre', 'we could not reach you'],
};
/** The venue cancelled a paid order and sent the money back. */
function refundNote(r: Refund) {
  const why = REFUND_WHY[r.reason] ? t(...REFUND_WHY[r.reason]) : r.note;
  const sum = fmtMoney(r.amount);
  return `${r.method === 'cash' ? t(`Remboursement de ${sum} remis en espèces`, `Refund of ${sum} given in cash`) : t(`Remboursement de ${sum} envoyé par Mobile Money`, `Refund of ${sum} sent by mobile money`)}${r.reference ? ` (${t('réf.', 'ref.')} ${r.reference})` : ''}. ${why ? `${t('Motif', 'Reason')} : ${why}.` : ''}`;
}
function cancelNote(o: Order) {
  if (o.refund) return refundNote(o.refund);
  if (o.cancelledByGuest) return t('Vous avez annulé cette commande. Rien ne vous sera facturé.', 'You cancelled this order. You will not be charged.');
  if (!o.expiredUnpaid) return t('Adressez-vous à l’établissement.', 'Please contact the venue.');
  return o.payment.provider ? t('Annulée automatiquement : le paiement Mobile Money n’a pas été reçu à temps. Si vous avez payé, appelez l’établissement avec votre référence.', 'Cancelled automatically: the mobile money payment did not arrive in time. If you paid, call the venue with your reference.')
    : t('Annulée automatiquement : elle n’a pas été réglée à la caisse à temps.', 'Cancelled automatically: it was not paid at the till in time.');
}

const Live = () => <span className="live"><i />{t('Mise à jour en direct', 'Live updates')}</span>;

/** Where the order is: number, state in words, steps, expected time. */
function StatusCard({ o, withLive }: { o: Order; withLive: boolean }) {
  const { info, zones, query } = useGuest();
  const m = o.mode || 'table';
  const steps = STEPS[m];
  const idx = stepIndex(o);
  const done = OVER.includes(o.status);
  const cancelled = o.status === 'cancelled';
  const sum = fmtMoney(o.total);
  const [title, sub] = cancelled ? [o.refund ? t('Annulée par le restaurant', 'Cancelled by the venue') : t('Commande annulée', 'Order cancelled'), cancelNote(o)]
    : o.awaitingPayment
      ? !o.payment.provider ? [t('Passez à la caisse', 'Please go to the till'), forPrep(o.prep, t(`Donnez le numéro ${o.number} et réglez ${sum} : la cuisine commence dès que c’est payé, puis nous livrons.`, `Give the number ${o.number} and pay ${sum}: the kitchen starts as soon as it is paid, then we deliver.`))]
        : [t('En attente de votre paiement', 'Waiting for your payment'), forPrep(o.prep, t('Payez ci-dessous : la cuisine commence dès que le paiement est vérifié.', 'Pay below: the kitchen starts as soon as the payment is checked.'))]
      : (STATUS_TEXT[m][o.status] || STATUS_TEXT[m].received).map((x) => forPrep(o.prep, t(...x)));
  // Estimated time for orders that leave the table.
  let eta = '';
  if (m !== 'table' && !done && !cancelled && !o.awaitingPayment) {
    const mins = (info.prepMinutes || 20) + (m === 'delivery' ? o.delivery?.minutes || zones.find((z) => z.name === o.delivery?.zone)?.minutes || 0 : 0);
    eta = fmtTime(new Date(new Date(o.createdAt).getTime() + mins * 60e3).toISOString());
  }
  const sent = query.new === '1' && o.status === 'received' && !o.awaitingPayment;
  const icons = ['receipt', o.prep === 'bar' ? 'bar' : 'kitchen', m === 'delivery' ? 'scooter' : m === 'takeaway' ? 'bag' : 'bell', m === 'delivery' ? 'home' : m === 'takeaway' ? 'bag' : 'dish'];
  const progress = cancelled ? null : <ol className="prog">{steps.map((s, i) => {
        const st = i < idx || done ? 'd' : i === idx && !o.awaitingPayment ? 'a' : '';
        return <li key={s[0]} className={`st ${st}`} aria-current={st === 'a' ? 'step' : undefined}><span className="c"><Icon name={st === 'd' ? 'check' : icons[i]} size={17} /></span>{forPrep(o.prep, t(...s))}</li>;
      })}</ol>;
  const flag = sent ? <span className="tag okt"><Icon name="check" size={14} />{t('Commande envoyée !', 'Order sent!')}</span> : null;
  // A delivery under way: the arrival time comes first, large.
  if (m === 'delivery' && eta) {
    return (
      <section className="card coming">
        <div className="row"><span className="tag">{t('Commande', 'Order')} {o.number}</span><span className="sp" />{flag}{withLive && !sent ? <span className="muted"><Live /></span> : null}</div>
        <div className="eta"><div><small>{t('Arrivée vers', 'Arrives around')}</small><div className="num">{eta}</div></div><h2>{title}</h2></div>
        <p className="muted">{sub}</p>
        {progress}
      </section>
    );
  }
  return (
    <section className={`card status${cancelled ? ' off' : ''}`}>
      {flag}
      <div className="muted">{t('Commande', 'Order')} · {m === 'table' ? tableLabel(o.tableName) : placeLabel(o)}</div>
      <div className="num">{o.number}</div>
      <h2>{title}</h2>
      <p className="muted">{sub}</p>
      {progress}
      <div className="times">
        <span>{eta ? t('Prête vers', 'Ready around') : t('Heure', 'Time')} <b>{eta || fmtTime(o.createdAt)}</b></span>
        {withLive && !done && !cancelled ? <Live /> : null}
      </div>
    </section>
  );
}

const itemStatus = (status: keyof typeof ITEM_STATUS, bar: boolean) => `${status === 'ready' ? '✓ ' : ''}${forPrep(bar ? 'bar' : '', t(...(ITEM_STATUS[status] || ['', ''])))}`;

/** Kitchen and bar, each with its own progress. */
function Stations({ o }: { o: Order }) {
  const { productById } = useGuest();
  return <section className="card"><h3>{t('Préparation', 'Preparation')}</h3>{stationsOf(o, productById).map((s) => (
    <div key={s.id} className="stn"><span className={`ico at-${s.id}`}><Icon name={s.id} /></span>
      <div className="grow"><b>{s.id === 'bar' ? t('Bar', 'Bar') : t('Cuisine', 'Kitchen')}</b><small>{s.items.map((i) => `${i.qty} × ${i.name}`).join(' · ')}</small></div>
      <span className={`tag s-${s.status}`}>{itemStatus(s.status, s.id === 'bar')}</span></div>))}</section>;
}

function Copy({ text }: { text: string }) {
  return <button className="copy" type="button" onClick={async () => { try { await navigator.clipboard.writeText(text); toast(t('Copié', 'Copied')); } catch { /* old browser: the value is on screen */ } }}>{t('Copier', 'Copy')}</button>;
}

/** How to pay by MTN / Airtel, then the live state of the cashier's check. */
function Momo({ o, done, onChange }: { o: Order; done: boolean; onChange: () => void }) {
  const p = o.payment;
  const label = p.label || '';
  if (p.status === 'confirmed') {
    return <div className="card row"><span className="ico okt"><Icon name="check" /></span><div className="grow"><b>{t('Paiement reçu', 'Payment received')}</b><small>{t(`${label} · ${fmtMoney(p.amount!)} · réf. ${p.reference}. Merci !`, `${label} · ${fmtMoney(p.amount!)} · ref. ${p.reference}. Thank you!`)}</small></div></div>;
  }
  const row = (name: string, value: string, copy = '') => <div className="us"><div className="grow"><small>{name}</small><span className="big">{value}</span></div>{copy ? <Copy text={copy} /> : null}</div>;
  const steps = [t('Dans le menu, choisissez le paiement à un marchand.', 'In the menu, choose merchant payment.'),
    t('Entrez le numéro marchand et le montant ci-dessus, puis la référence si on vous la demande.', 'Enter the merchant number and amount above, then the reference if asked.'),
    t('Validez avec votre code secret. Gardez le SMS de confirmation.', 'Confirm with your PIN. Keep the confirmation SMS.')];
  return (
    <section className="card momo">
      <div className="row"><PayLogo id={p.provider!} /><h2 className="grow">{t(`Payer par ${label}`, `Pay with ${label}`)}</h2></div>
      {o.awaitingPayment ? <p className="lockline"><Icon name="lock" size={18} /><span>{forPrep(o.prep, t('Votre commande part en cuisine dès que le paiement est vérifié.', 'Your order goes to the kitchen as soon as the payment is checked.'))}</span></p> : null}
      {p.status === 'rejected' ? <Notice tone="err">{t('La caisse n’a pas trouvé votre paiement. Vérifiez le numéro, le montant et la référence, ou adressez-vous au personnel.', 'The till could not find your payment. Check the number, amount and reference, or ask the staff.')}</Notice> : null}
      <div className="amount"><small>{t('Montant', 'Amount')}</small><span>{fmtMoney(p.amount!)}</span><Copy text={String(p.amount)} /></div>
      {row(t('Numéro marchand', 'Merchant number'), p.merchant || '', (p.merchant || '').replace(/\s+/g, ''))}
      {p.merchantName ? row(t('Nom du compte', 'Account name'), p.merchantName) : null}
      {row(t('Référence (motif)', 'Reference'), p.reference || '', p.reference)}
      <a className="b3 w" href={`tel:${(p.ussd || '').replace(/#/g, '%23')}`}><Icon name="phone" size={18} />{t(`Ouvrir ${label} (${p.ussd})`, `Open ${label} (${p.ussd})`)}</a>
      <ol className="how">{steps.map((s, i) => <li key={i}><span className="n">{i + 1}</span><span>{s}</span></li>)}</ol>
      <div className="wait" role="status"><span className="spin" />{t('En attente de vérification par la caisse…', 'Waiting for the till to check…')}</div>
      {done ? null : <button className="btn" type="button" onClick={onChange}>{t('Changer de mode de paiement', 'Change payment method')}</button>}
    </section>
  );
}

/** Switch between counter, MTN and Airtel until the payment is confirmed. */
function PaymentSheet({ o, url, onClose, onDone }: { o: Order; url: string; onClose: () => void; onDone: (o: Order) => void }) {
  const { menu, info } = useGuest();
  const offered = menu.payments || {};
  const m = o.mode || 'table';
  const current: PayId = o.payment.provider || 'counter';
  const counterOk = m === 'table' || !!o.fromTable || (m === 'takeaway' && info.payOnPickup);
  async function choose(id: PayId) {
    if (id === current) { onClose(); return; }
    try {
      const data = await request<Order>(`${url}/payment`, { body: { payment: id } });
      onDone(data);
      toast(t('Mode de paiement modifié', 'Payment method changed'));
    } catch (err) { toast(lostText(err), 'err'); }
  }
  const option = (id: PayId, title: string, hint: string, enabled = true) => <button className="pm" type="button" role="radio" aria-checked={id === current} disabled={!enabled} onClick={() => choose(id)}>
    <PayLogo id={id} /><span className="grow"><b>{title}</b><small>{hint}</small></span><span className="radio" /></button>;
  const momoHint = (on: boolean) => (on ? t('Directement sur le compte de l’établissement.', 'Straight into the venue’s account.') : t('Non proposé ici', 'Not offered here'));
  return <Sheet label={t('Mode de paiement', 'Payment method')} onClose={onClose} back>
    <h2>{t('Comment voulez-vous payer ?', 'How do you want to pay?')}</h2>
    <div className="card list" role="radiogroup">
      {counterOk ? option('counter', m === 'takeaway' ? t('Payer au retrait', 'Pay on pickup') : t('Payer au comptoir', 'Pay at the counter'), m === 'delivery' ? t('À la caisse avant de partir : la préparation commence dès que c’est réglé.', 'At the till before you leave: preparation starts once it is paid.') : t('Espèces, carte ou mobile money à la caisse.', 'Cash, card or mobile money at the till.')) : null}
      {option('mtn', 'MTN Mobile Money', momoHint(!!offered.mtn), !!offered.mtn)}
      {option('airtel', 'Airtel Money', momoHint(!!offered.airtel), !!offered.airtel)}
    </div>
  </Sheet>;
}

/** Confirmation, then cancel this order (only while the kitchen has not started it). */
function CancelSheet({ o, url, onClose, onDone, refresh }: { o: Order; url: string; onClose: () => void; onDone: (o: Order) => void; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  async function yes() {
    setBusy(true);
    try {
      const data = await request<Order>(`${url}/cancel`, { body: {} });
      onDone(data);
      toast(t('Commande annulée', 'Order cancelled'));
    } catch (err) { onClose(); refresh(); toast(lostText(err), 'err'); }
  }
  return <Sheet label={t('Annuler ma commande', 'Cancel my order')} onClose={onClose} back>
    <h2>{t('Annuler cette commande ?', 'Cancel this order?')}</h2>
    <p className="muted">{forPrep(o.prep, o.awaitingPayment ? t('Vous n’avez rien à payer : la commande n’est pas encore partie en cuisine.', 'You have nothing to pay: the order has not gone to the kitchen yet.')
      : t('La cuisine ne l’a pas encore commencée. Une fois annulée, il faudra la refaire si vous changez d’avis.', 'The kitchen has not started it yet. Once cancelled, you will need to order again if you change your mind.'))}</p>
    {o.awaitingPayment && o.payment.provider ? <Notice>{t('Vous avez déjà envoyé l’argent ? N’annulez pas : la caisse va le vérifier. En cas de doute, appelez l’établissement avec votre référence.', 'Already sent the money? Do not cancel: the till will check it. If in doubt, call the venue with your reference.')}</Notice> : null}
    <div className="btns"><button className="btn" type="button" onClick={onClose}>{t('Non, garder', 'No, keep it')}</button><button className="btn danger" type="button" disabled={busy} onClick={yes}>{t('Oui, annuler', 'Yes, cancel')}</button></div>
  </Sheet>;
}

/** Review form, once the order was served or paid; announced before. */
function ReviewArea({ o, url, onDone }: { o: Order; url: string; onDone: (o: Order) => void }) {
  const g = useGuest();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [name, setName] = useState(o.customerName || '');
  const [busy, setBusy] = useState(false);
  if (o.review) return <div className="card center"><Stars value={o.review.rating} /><b>{t('Merci pour votre avis !', 'Thank you for your review!')}</b>{o.review.comment ? <p className="muted">« {o.review.comment} »</p> : null}</div>;
  if (!o.canReview) {
    if (o.status === 'cancelled') return null;
    return <div className="card row"><span className="ico amb"><Icon name="star" /></span><div className="grow"><b>{t('Votre avis compte', 'Your opinion matters')}</b>
      <small>{o.mode && o.mode !== 'table' ? t('Vous pourrez noter votre commande ici dès qu’elle sera livrée ou retirée.', 'You can rate your order here once it is delivered or picked up.') : drinksOnly(g.menu) ? t('Vous pourrez noter votre commande ici dès qu’elle sera servie (ou payée).', 'You can rate your order here as soon as it is served (or paid).') : t('Vous pourrez noter votre repas ici dès qu’il sera servi (ou payé).', 'You can rate your meal here as soon as it is served (or paid).')}</small></div></div>;
  }
  const words = [t('Touchez une étoile', 'Tap a star'), t('Décevant', 'Disappointing'), t('Moyen', 'Average'), t('Bien', 'Good'), t('Très bien', 'Very good'), t('Excellent !', 'Excellent!')];
  async function send() {
    setBusy(true);
    try {
      const data = await request<Order>(`${url}/review`, { body: { rating, comment, name } });
      g.forgetReviews();
      toast(t('Merci pour votre avis !', 'Thank you for your review!'));
      onDone(data);
    } catch (err) { toast(lostText(err), 'err'); }
    setBusy(false);
  }
  return <section className="card form">
    <div className="center"><h2>{drinksOnly(g.menu) ? t('Comment s’est passée votre soirée ?', 'How was your evening?') : t('Comment s’est passé votre repas ?', 'How was your meal?')}</h2>
      <p className="muted">{t(`Votre avis s’affichera sur la page de ${g.menu.company.name}.`, `Your review will show on ${g.menu.company.name}’s page.`)}</p>
      <div className="pick" role="radiogroup" aria-label={t('Votre note', 'Your rating')}>{[1, 2, 3, 4, 5].map((i) => <button key={i} type="button" role="radio" aria-checked={i === rating} aria-label={String(i)} className={i <= rating ? 'on' : ''} onClick={() => setRating(i)}>★</button>)}</div>
      <small>{words[rating]}</small></div>
    <label className="lab">{t('Votre avis', 'Your review')}<textarea className="field" rows={3} maxLength={600} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={drinksOnly(g.menu) ? t('Un mot sur le service, l’ambiance… (facultatif)', 'A word on the service, the atmosphere… (optional)') : t('Un mot sur les plats, le service, l’ambiance… (facultatif)', 'A word on the food, service, atmosphere… (optional)')} /></label>
    <label className="lab">{t('Prénom affiché', 'Name shown')}<input className="field" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Votre prénom', 'Your first name')} /></label>
    <button className="b3 w" type="button" disabled={!rating || busy} onClick={send}>{t('Publier mon avis', 'Post my review')}</button>
  </section>;
}

export function Track({ orderKey }: { orderKey: string }) {
  const g = useGuest();
  const { menu, go, productById, online } = g;
  const url = `${g.api}/track/${enc(orderKey)}`;
  const { order: o, error, show, refresh } = useLiveOrder(url);
  const [sheet, setSheet] = useState<'pay' | 'cancel' | null>(null);
  const [noMap, setNoMap] = useState(false);

  // Paid, or too late, while a window was open: it closes by itself.
  useEffect(() => {
    if (!o) return;
    if (sheet === 'pay' && (o.payment.paid || ['cancelled', 'served', 'delivered', 'on_the_way'].includes(o.status))) setSheet(null);
    if (sheet === 'cancel' && !o.cancellable) {
      setSheet(null);
      if (o.status !== 'cancelled') toast(forPrep(o.prep, t('La cuisine vient de commencer : adressez-vous au serveur.', 'The kitchen just started: please ask your waiter.')), 'err');
    }
  }, [o, sheet]);

  if (!o) return <div className="page"><TopBar title={t('Ma commande', 'My order')} /><main className="body">{error ? <Empty icon="receipt"><p>{error}</p></Empty> : <Loading />}</main></div>;

  const m = o.mode || 'table';
  const c = menu.company;
  const d = o.delivery;
  const done = OVER.includes(o.status);
  const cancelled = o.status === 'cancelled';
  const p = o.payment;
  const onMap = !noMap && m === 'delivery' && o.status === 'on_the_way' && !!d?.riderAt;
  const update = (next: Order) => { setSheet(null); show(next); };
  const changeBtn = <button className="btn" type="button" onClick={() => setSheet('pay')}>{t('Changer de mode de paiement', 'Change payment method')}</button>;
  // Cancel while the kitchen has not started; afterwards, a short note on who to ask.
  const cancelArea = ['cancelled', 'served', 'ready', 'on_the_way', 'delivered'].includes(o.status) ? null
    : o.cancellable ? <button className="btn danger" type="button" onClick={() => setSheet('cancel')}>{o.awaitingPayment ? t('Je ne veux plus commander : annuler', 'I no longer want it: cancel') : t('Annuler ma commande', 'Cancel my order')}</button>
      : o.status === 'preparing' ? <p className="hint">{online ? t('Commande en préparation : pour l’annuler, appelez l’établissement.', 'Being prepared: to cancel it, please call the venue.') : t('Commande en préparation : pour l’annuler, adressez-vous au serveur.', 'Being prepared: to cancel it, please ask your waiter.')}</p> : null;
  const row = (label: string, value: ReactNode) => <div className="line"><span className="muted">{label}</span><span>{value}</span></div>;

  return (
    <div className="page track">
      {onMap ? <div className="tmap"><RiderMap d={d!} onFail={() => setNoMap(true)} />
        <div className="cover-bar"><button className="ib f go-back" type="button" aria-label={t('Retour', 'Back')} onClick={g.back}><Icon name="back" /></button><span className="sp" /><LangSwitch /></div>
        <span className="chip tlive"><Live /></span></div>
        : <TopBar title={t('Ma commande', 'My order')} />}
      <main className={`body${onMap ? ' over' : ''}`}>
        <StatusCard o={o} withLive={!onMap} />
        {onMap ? <p className="hint">{t('Position de votre livreur, mise à jour toutes les 10 secondes', 'Your rider’s position, updated every 10 seconds')}</p> : null}
        {p.provider && !cancelled && !p.paid ? <Momo o={o} done={done} onChange={() => setSheet('pay')} /> : null}
        {/* About to pay: changing one's mind is offered right under the payment. */}
        {o.awaitingPayment ? cancelArea : null}
        {!cancelled && !done && !o.awaitingPayment && o.status !== 'on_the_way' ? <Stations o={o} /> : null}

        {m === 'delivery' && d ? <section className="card list"><h3>{t('Livraison', 'Delivery')}</h3>
          {d.rider && ['on_the_way', 'delivered'].includes(o.status) ? <div className="ui"><span className="avatar lg">{d.rider.slice(0, 1).toUpperCase()}</span><div className="grow"><small>{t('Votre livreur', 'Your rider')}</small><b>{d.rider}</b></div></div> : null}
          <div className="ui"><span className="ico v"><Icon name="pin" /></span><div className="grow"><small>{t('Livraison à', 'Delivering to')}</small><b>{d.label || d.address || d.zone || (d.distanceKm ? `~${fmtKm(d.distanceKm)}` : t('votre position', 'your location'))}</b>{d.landmark ? <small>{d.landmark}</small> : null}</div></div>
          {c.phone ? <a className="btn" href={telHref(c.phone)}><Icon name="phone" size={18} />{t(`Appeler ${c.name}`, `Call ${c.name}`)}</a> : null}
        </section> : null}
        {m === 'takeaway' && !done && !cancelled ? <section className="card list"><h3>{t('Retrait', 'Pickup')}</h3>
          <div className="ui"><span className="ico"><Icon name="bag" /></span><div className="grow"><small>{t('À retirer chez', 'Pick up at')}</small><b>{c.name}</b>{c.address ? <small>{c.address}</small> : null}</div></div>
          <RouteLink point={c.location} /></section> : null}

        <section className="card"><div className="row"><VenueLogo /><h3 className="grow flat">{done && p.paid ? t('Votre reçu', 'Your receipt') : t('Ma commande', 'My order')}</h3><span className="muted">{o.number}</span></div>
          {o.items.map((i, n) => {
            const prod = productById.get(i.productId || '');
            return <div key={n} className="ui"><span className="ph">{prod?.photo ? <img src={prod.photo} alt="" loading="lazy" /> : <Icon name={isDrink(prod) ? 'bar' : 'dish'} />}</span>
              <div className="grow"><b>{i.qty} × {i.name}</b>{i.note ? <small>{i.note}</small> : null}{!cancelled && !o.awaitingPayment && !done ? <span className={`tag s-${i.status}`}>{itemStatus(i.status, isDrink(prod))}</span> : null}</div>
              <span className="price">{fmtMoney(i.qty * i.unitPrice)}</span></div>;
          })}
          {d ? row([t('Livraison', 'Delivery'), d.zone || (d.distanceKm ? `~${fmtKm(d.distanceKm)}` : '')].filter(Boolean).join(' · '), d.fee ? fmtMoney(d.fee) : t('Offerte', 'Free')) : null}
          <div className="line total"><span>Total</span><span>{fmtMoney(o.total)}</span></div></section>

        {cancelled ? null : <section className="card"><h3>{t('Paiement', 'Payment')}</h3>
          {row(t('Moyen', 'Method'), p.provider ? p.label : m === 'takeaway' ? t('Au retrait', 'On pickup') : m === 'delivery' ? t('À la caisse', 'At the till') : t('Comptoir ou serveur', 'Counter or waiter'))}
          {row(t('Statut', 'Status'), p.paid ? <span className="tag okt"><Icon name="check" size={14} />{t('Payé', 'Paid')}</span> : <span className="tag s-pay">{p.provider ? t('En attente', 'Pending') : t('À régler', 'To pay')}</span>)}
          <div className="line total"><span>{p.paid ? t('Montant payé', 'Amount paid') : t('À payer', 'To pay')}</span><span>{fmtMoney(o.total)}</span></div>
          {!p.provider && !p.paid && !done && Object.keys(menu.payments || {}).length ? changeBtn : null}</section>}

        <ReviewArea o={o} url={url} onDone={show} />
        {o.awaitingPayment ? null : cancelArea}
        <div className="btns"><button className="btn primary" type="button" onClick={() => go()}><Icon name="plus" size={18} />{t('Commander encore', 'Order more')}</button><button className="btn" type="button" onClick={() => go('commandes')}><Icon name="receipt" size={18} />{t('Mes commandes', 'My orders')}</button></div>
      </main>
      {sheet === 'pay' ? <PaymentSheet o={o} url={url} onClose={() => setSheet(null)} onDone={update} /> : null}
      {sheet === 'cancel' ? <CancelSheet o={o} url={url} onClose={() => setSheet(null)} onDone={update} refresh={refresh} /> : null}
    </div>
  );
}
