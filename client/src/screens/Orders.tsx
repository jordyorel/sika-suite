import { useEffect, useState } from 'react';
import { request } from '../lib/api';
import { enc, fmtMoney, fmtTime, t } from '../lib/core';
import { STEPS, forPrep, placeLabel, stepIndex } from '../lib/order';
import type { Order, SentOrder } from '../lib/types';
import { TopBar, useGuest } from '../guest';
import { Empty } from '../ui';

/** An order sent from this phone, with its live status and payment. */
function SentRow({ o }: { o: SentOrder }) {
  const { api, go } = useGuest();
  const [d, setD] = useState<Order | null | undefined>(undefined);
  useEffect(() => { let on = true; request<Order>(`${api}/track/${enc(o.key)}`).then((x) => { if (on) setD(x); }, () => { if (on) setD(null); }); return () => { on = false; }; }, [o.key]);
  const p = d?.payment;
  const m = d?.mode || 'table';
  const n = d ? d.items.filter((i) => i.status !== 'cancelled').reduce((a, i) => a + i.qty, 0) : 0;
  const status = d === undefined ? '…' : !d ? '—' : d.status === 'cancelled' ? t('Annulée', 'Cancelled') : d.awaitingPayment ? t('À payer', 'To pay') : forPrep(d.prep, t(...STEPS[m][stepIndex(d)]));
  const pay = !p ? '' : p.paid ? t('Payée', 'Paid')
    : p.provider ? (p.status === 'rejected' ? t(`${p.label} : paiement non trouvé`, `${p.label}: payment not found`) : t(`${p.label} : en attente de vérification`, `${p.label}: waiting for check`))
      : m === 'takeaway' ? t('À régler au retrait', 'To pay on pickup') : t('À régler au comptoir', 'To pay at the counter');
  return (
    <button className="card sent" type="button" onClick={() => go(`suivi/${enc(o.key)}`)}>
      <span className="grow"><b>{t('Commande', 'Order')} {o.number}</b><small>{placeLabel(o)} · {fmtTime(o.at)}</small>{d ? <small>{n} {n > 1 ? t('articles', 'items') : t('article', 'item')} · {pay}</small> : null}</span>
      <span className="side"><span className={`tag s-${d ? (d.awaitingPayment ? 'pay' : d.status) : ''}`}>{status}</span><span className="price">{fmtMoney(o.total)}</span></span>
    </button>
  );
}
export const SentOrders = ({ list }: { list: SentOrder[] }) => <>{list.map((o) => <SentRow key={o.key} o={o} />)}</>;

export function Orders() {
  const list = useGuest().myOrders();
  return (
    <div className="page">
      <TopBar title={t('Mes commandes', 'My orders')} />
      <main className="body">{list.length ? <SentOrders list={list} /> : <Empty icon="receipt"><p>{t('Aucune commande depuis ce téléphone.', 'No orders from this phone yet.')}</p></Empty>}</main>
    </div>
  );
}
