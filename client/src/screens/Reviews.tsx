import { useEffect, useState } from 'react';
import { fmtAgo, fmtRating, t } from '../lib/core';
import { drinksOnly } from '../lib/order';
import type { Review, Reviews } from '../lib/types';
import { TopBar, useGuest } from '../guest';
import { Empty, Loading, Stars } from '../ui';

export function ReviewCard({ r, compact = false }: { r: Review; compact?: boolean }) {
  const { menu } = useGuest();
  const name = r.name || t('Client', 'Guest');
  return (
    <article className={`review${compact ? ' compact' : ' card'}`}>
      <div className="row"><span className="avatar">{name.slice(0, 1).toUpperCase()}</span><div className="grow"><b>{name}</b><small>{fmtAgo(r.createdAt)}</small></div><Stars value={r.rating} /></div>
      {r.comment ? <p>{r.comment}</p> : null}
      {r.reply && !compact ? <div className="reply"><b>{t(`Réponse de ${menu.company.name}`, `Reply from ${menu.company.name}`)}</b><p>{r.reply.text}</p></div> : null}
    </article>
  );
}

export function ReviewsScreen() {
  const g = useGuest();
  const [rv, setRv] = useState<Reviews | null | undefined>(undefined);
  useEffect(() => { let on = true; g.loadReviews(true).then((r) => { if (on) setRv(r); }); return () => { on = false; }; }, []);
  return (
    <div className="page">
      <TopBar title={t('Avis des clients', 'Guest reviews')} />
      <main className="body">
        {rv === undefined ? <Loading /> : !rv?.count
          ? <Empty icon="star"><p>{drinksOnly(g.menu) ? t('Aucun avis pour l’instant. Après votre commande, vous pourrez donner le vôtre depuis le suivi.', 'No reviews yet. After your order, you can leave yours from the tracking page.') : t('Aucun avis pour l’instant. Après votre repas, vous pourrez donner le vôtre depuis le suivi de commande.', 'No reviews yet. After your meal, you can leave yours from the order tracking page.')}</p></Empty>
          : <>
            <div className="card rating">
              <div className="rating-big"><span className="num">{fmtRating(rv.average)}</span><Stars value={rv.average} /><small>{t(`${rv.count} avis`, `${rv.count} review${rv.count > 1 ? 's' : ''}`)}</small></div>
              <div className="rating-bars">{[5, 4, 3, 2, 1].map((n) => <div key={n}><span>{n}★</span><i><span style={{ width: `${(rv.distribution[n - 1] / Math.max(...rv.distribution, 1)) * 100}%` }} /></i><small>{rv.distribution[n - 1]}</small></div>)}</div>
            </div>
            {rv.items.map((r, i) => <ReviewCard key={i} r={r} />)}
          </>}
      </main>
    </div>
  );
}
