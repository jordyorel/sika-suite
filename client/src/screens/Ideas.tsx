import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { request } from '../lib/api';
import { enc, fmtMoney, t } from '../lib/core';
import { isDrink } from '../lib/order';
import type { Product } from '../lib/types';
import { useGuest } from '../guest';
import { Icon, toast } from '../ui';

/**
 * A row of small cards: what goes with the given items, worked out by the server from the venue's own
 * past orders (src/suggest.js). Asked once, so a card added from here stays in its place.
 */
export function Ideas({ title, items, withCart = false }: { title: string; items: (string | null)[]; withCart?: boolean }) {
  const g = useGuest();
  const rail = useRef<HTMLDivElement>(null);
  const [known] = useState(() => [...new Set(items.filter((x): x is string => !!x))]);
  const [ids, setIds] = useState<string[]>([]);
  const { api, menu } = g;
  useEffect(() => {
    let left = false;
    request<{ ids: string[] }>(`${api}/suggest?items=${known.map(enc).join(',')}`).then((r) => r.ids)
      .catch(() => (menu.popular || []).filter((id) => !known.includes(id)))
      .then((next) => { if (!left) setIds(next); });
    return () => { left = true; };
  }, [api, known]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = ids.map((id) => g.productById.get(id)).filter((p): p is Product => !!p && !p.soldOut).slice(0, 8);
  if (!g.venueOpen || list.length < 2) return null;
  const add = (p: Product) => {
    const top = rail.current!.getBoundingClientRect().top;
    let added = false;
    flushSync(() => { added = g.add(p.id); });
    if (added) toast(`${p.name} ${t('ajouté', 'added')}`);
    // The cart above grows, but the rail stays under the finger.
    if (rail.current) window.scrollBy({ top: rail.current.getBoundingClientRect().top - top, behavior: 'instant' });
  };
  return <section className="ideas">
    <h2 className="sec"><Icon name="sparkle" size={18} />{title}</h2>
    <div className="hs" ref={rail}>{list.map((p) => {
      const n = g.qtyOf(p.id);
      return <button key={p.id} className={`sug small${n ? ' in' : ''}`} type="button" aria-label={`${t('Ajouter', 'Add')} ${p.name}${n ? ` · ${t(`${n} dans le panier`, `${n} in the cart`)}` : ''}`} onClick={() => add(p)}>
        <span className="ph">{p.photo ? <img src={p.photo} alt="" /> : <Icon name={isDrink(p) ? 'bar' : 'dish'} size={28} />}{n ? <span className="tag rank"><Icon name="check" size={12} />{n}</span> : null}<span className="plus"><Icon name="plus" size={15} /></span></span>
        <b>{p.name}</b>
        <span className="price">{fmtMoney(p.price)}</span>
      </button>;
    })}</div>
    {withCart && g.count ? <button className="b3 w tocart" type="button" onClick={() => g.go('panier')}><Icon name="cart" size={20} /><span className="grow">{t(`Voir mon panier (${g.count})`, `View my cart (${g.count})`)}</span><b>{fmtMoney(g.total)}</b></button> : null}
  </section>;
}
