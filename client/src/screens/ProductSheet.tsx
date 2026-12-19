import { useState } from 'react';
import { fmtMoney, t } from '../lib/core';
import { isDrink } from '../lib/order';
import type { Product } from '../lib/types';
import { useGuest } from '../guest';
import { Notice, Sheet, Stepper, toast } from '../ui';

export function ProductSheet({ p: shown, onClose }: { p: Product; onClose: () => void }) {
  const g = useGuest();
  const p = g.productById.get(shown.id) || shown; // its stock may change while the sheet is open
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const cat = g.menu.categories.find((x) => x.id === p.categoryId);
  const add = () => { if (!g.add(p.id, qty, note.trim())) return; onClose(); toast(`${p.name} ${t('ajouté', 'added')}`); };
  return (
    <Sheet label={p.name} onClose={onClose} photo={p.photo}>
      <div className="ps-head">
        {cat ? <small className="muted">{cat.name}</small> : null}
        <h2>{p.name}</h2>
        {p.description ? <p className="muted">{p.description}</p> : null}
        <div className="price lg">{fmtMoney(p.price)}</div>
      </div>
      {p.soldOut ? <Notice>{t('Épuisé pour le moment.', 'Sold out for now.')}</Notice> : g.venueOpen ? <>
        <label className="lab">{t('Une demande particulière ?', 'Any special request?')}
          <textarea className="field" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder={isDrink(p) ? t('Ex. sans glace, bien frais…', 'E.g. no ice, well chilled…') : t('Ex. sans piment, bien cuit…', 'E.g. no chili, well done…')} /></label>
        <div className="ps-foot">
          <Stepper qty={qty} trash={false} minusLabel={t('Diminuer', 'Decrease')} plusLabel={t('Augmenter', 'Increase')} onMinus={() => setQty(Math.max(1, qty - 1))} onPlus={() => setQty(Math.min(20, qty + 1))} />
          <button className="b3" type="button" onClick={add}>{t('Ajouter', 'Add')} · {fmtMoney(qty * p.price)}</button>
        </div>
      </> : <Notice>{g.online ? t('La commande ouvrira avec l’établissement.', 'Ordering opens with the venue.') : t('Appelez un serveur pour commander.', 'Call a waiter to order.')}</Notice>}
    </Sheet>
  );
}
