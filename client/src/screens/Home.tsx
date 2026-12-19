import { useEffect, useRef, useState } from 'react';
import { fmtMoney, fmtRating, hhmm, t, telHref, type Pair } from '../lib/core';
import { drinksOnly, isDrink, tableLabel } from '../lib/order';
import type { Product, Reviews } from '../lib/types';
import { CartButton, VenueLogo, soldOutText, useGuest, type GuestCtx } from '../guest';
import { Empty, Icon, LangSwitch, Notice, RouteLink, Sheet, Stepper, toast } from '../ui';
import { ModeInfo, ModeTiles } from './Modes';
import { ProductSheet } from './ProductSheet';
import { ReviewCard } from './Reviews';

const DAYS: Pair[] = [['lundi', 'Monday'], ['mardi', 'Tuesday'], ['mercredi', 'Wednesday'], ['jeudi', 'Thursday'], ['vendredi', 'Friday'], ['samedi', 'Saturday'], ['dimanche', 'Sunday']];

/** "Open · closes at 23:00" / "Closed · opens tomorrow at 11:00". */
function OpenLabel({ info }: Pick<GuestCtx, 'info'>) {
  if (!info.enabled) return null;
  if (info.open) return <span className="open on">{info.closesAt ? t(`Ouvert · ferme à ${hhmm(info.closesAt)}`, `Open · closes at ${info.closesAt}`) : t('Ouvert', 'Open')}</span>;
  const o = info.opensAt;
  if (!o) return <span className="open">{t('Fermé pour le moment', 'Closed for now')}</span>;
  const today = (new Date().getDay() + 6) % 7;
  const day = o.today ? t('aujourd’hui', 'today') : o.day === (today + 1) % 7 ? t('demain', 'tomorrow') : t(...DAYS[o.day]);
  return <span className="open">{t(`Fermé · ouvre ${day} à ${hhmm(o.time)}`, `Closed · opens ${day} at ${o.time}`)}</span>;
}

function InfoSheet({ onClose }: { onClose: () => void }) {
  const c = useGuest().menu.company;
  const row = (icon: string, label: string, value: string) => (value ? <div className="ui"><span className="ico"><Icon name={icon} /></span><div><small>{label}</small><div>{value}</div></div></div> : null);
  return (
    <Sheet label={c.name} onClose={onClose}>
      <h2>{c.name}</h2>
      {c.description ? <p className="muted">{c.description}</p> : null}
      {c.hours || c.address ? <div className="card list">{row('clock', t('Horaires', 'Opening hours'), c.hours)}{row('pin', t('Adresse', 'Address'), c.address)}</div> : null}
      <div className="btns"><RouteLink point={c.location} />{c.phone ? <a className="btn" href={telHref(c.phone)}><Icon name="phone" size={18} />{t('Appeler', 'Call')}</a> : null}</div>
    </Sheet>
  );
}

/** "+" button, or "− 2 +" once the dish is in the cart. */
function AddControl({ p }: { p: Product }) {
  return useGuest().venueOpen && !p.soldOut ? <div className="ctl"><AddButton p={p} /></div> : null;
}
function AddButton({ p }: { p: Product }) {
  const g = useGuest();
  const n = g.qtyOf(p.id);
  if (!n) {
    return <button className="plus" type="button" aria-label={`${t('Ajouter', 'Add')} ${p.name}`}
      onClick={(e) => { e.stopPropagation(); g.add(p.id); toast(`${p.name} ${t('ajouté', 'added')}`); }}><Icon name="plus" size={18} /></button>;
  }
  return <Stepper qty={n} minusLabel={t('Retirer un', 'Remove one')} plusLabel={t('Ajouter un', 'Add one')} onMinus={() => g.removeOne(p.id)} onPlus={() => g.add(p.id)} />;
}

export function Home() {
  const g = useGuest();
  const { menu, info, online, go, venueOpen, route } = g;
  const c = menu.company;
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<Product | null>(null);
  const [infos, setInfos] = useState(false);
  const [reviews, setReviews] = useState<Reviews | null>(null);
  const [tab, setTab] = useState('');
  const [stuck, setStuck] = useState(false);
  const nav = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; g.loadReviews().then((r) => { if (on) setReviews(r); }); return () => { on = false; }; }, []);

  const term = search.trim().toLowerCase();
  const usable = menu.categories.filter((x) => menu.products.some((p) => p.categoryId === x.id));
  const groups = usable.map((cat) => ({ cat, items: menu.products.filter((p) => p.categoryId === cat.id && (!term || `${p.name} ${p.description}`.toLowerCase().includes(term))) })).filter((x) => x.items.length);
  const ids = groups.map((x) => x.cat.id).join();

  // Highlight the tab of the category being read.
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setTab((vis.target as HTMLElement).dataset.section!);
    }, { rootMargin: '-120px 0px -65% 0px' });
    list.current!.querySelectorAll('[data-section]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);
  const current = usable.some((x) => x.id === tab) ? tab : usable[0]?.id;
  useEffect(() => {
    const b = tabs.current?.querySelector<HTMLElement>('[aria-selected=true]');
    if (b) tabs.current!.scrollTo({ left: b.offsetLeft - 16, behavior: 'smooth' });
  }, [current]);
  useEffect(() => {
    const onScroll = () => setStuck(nav.current!.getBoundingClientRect().top <= 0.5);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const jump = (id: string) => {
    const el = list.current!.querySelector(`[data-section="${id}"]`);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - nav.current!.getBoundingClientRect().height + 2, behavior: 'smooth' });
  };

  /** "120+ commandés" over the last 30 days, only past a real threshold. */
  const soldText = (p: Product) => {
    const q = menu.sold?.[p.id];
    if (!q) return '';
    const r = q >= 1000 ? `${Math.floor(q / 100) / 10}k` : q >= 100 ? `${Math.floor(q / 50) * 50}` : `${Math.floor(q / 10) * 10}`;
    return t(`${r}+ commandés`, `${r}+ ordered`);
  };
  const kind = ({ lounge: t('Lounge bar', 'Lounge bar'), nightclub: t('Boîte de nuit', 'Nightclub'), bar: t('Bar', 'Bar'), restaurant: t('Restaurant', 'Restaurant') } as Record<string, string>)[c.profile?.type || ''];
  const where = c.address ? c.address.split(',').slice(-2).join(',').trim() : '';
  const pop = g.popular.slice(0, 8);
  // MISE DE CÔTÉ : l'appli Sika pour les clients n'est pas en service (public/js/views/client-app.js).
  // const fromApp = online && sessionStorage.getItem('sika-from-app') === '1';
  const rating = menu.rating?.count ? menu.rating : null;

  return (
    <div className="page home">
      <header className={`cover${c.cover ? '' : ' plain'}`}>
        {c.cover ? <img src={c.cover} alt="" /> : null}
        <div className="cover-bar">
          {/* MISE DE CÔTÉ : fromApp ? <a className="ib f" href="/#/sika" aria-label={t('Retour à Sika', 'Back to Sika')}><Icon name="back" /></a> : null */}
          {g.myOrders().length ? <button className="chip" type="button" onClick={() => go('commandes')}><Icon name="receipt" size={18} />{t('Mes commandes', 'My orders')}</button> : null}
          <span className="sp" /><LangSwitch /><CartButton />
        </div>
      </header>
      <main className="body over">
        <section className="card ident">
          <VenueLogo size={52} />
          <div>
            <h1>{c.name}</h1>
            <p className="muted">{[kind, where].filter(Boolean).join(' · ')}</p>
            {rating || online ? <p className="meta">
              {rating ? <button type="button" onClick={() => go('avis')}><span className="amb">★</span> {fmtRating(rating.average)} <span className="muted">{t(`${rating.count} avis`, `${rating.count} review${rating.count > 1 ? 's' : ''}`)}</span></button> : null}
              {online ? <OpenLabel info={info} /> : null}
            </p> : null}
          </div>
          {c.description || c.hours || c.phone || c.location || c.address ? <button className="chip infos" type="button" onClick={() => setInfos(true)}><Icon name="info" size={19} />{t('Infos', 'Info')}</button> : null}
        </section>

        {!online ? <div className="here"><Icon name="qr" /><span><b>{tableLabel(menu.table?.name)}</b> · {t('Commandez ici, sans compte', 'Order here, no account')}</span></div> : null}
        {route.tableLink || (online && g.onSiteOnly) ? <div className="here"><Icon name="qr" /><span><b>{t('Vous êtes sur place ?', 'Are you at the venue?')}</b> {g.onSiteOnly ? t('Ici, on commande seulement sur place. Scannez le QR code de votre table pour commander.', 'Orders are taken on site only. Scan the QR code on your table to order.') : t('Scannez le QR code de votre table pour être servi et payer sur place.', 'Scan the QR code on your table to be served and pay there.')}</span></div> : null}
        {venueOpen || (online && !g.onSiteOnly) ? <>{g.modes.length > 1 ? <ModeTiles /> : null}{/* Eating in needs no explanation. */}{online || g.mode !== 'table' ? <ModeInfo /> : null}</> : null}
        {!venueOpen && !(online && g.onSiteOnly) ? <Notice>{online
          ? (info.enabled && !info.open ? t('Nous sommes fermés : vous pouvez consulter la carte et commander dès l’ouverture.', 'We are closed: browse the menu and order as soon as we open.') : t('La commande en ligne n’est pas disponible pour le moment.', 'Online ordering is not available right now.'))
          : t('La commande depuis la table est fermée pour le moment. Consultez la carte et appelez un serveur pour commander.', 'Ordering from the table is closed right now. Browse the menu and call a waiter to order.')}</Notice> : null}

        {pop.length >= 3 ? <section>
          <h2 className="sec">{t('Les plus demandés', 'Most ordered')}</h2>
          <div className="hs">{pop.map((p, i) => (
            <article key={p.id} className={`sug big${p.soldOut ? ' out' : ''}`} tabIndex={0} role="button" aria-label={p.name} onClick={() => setShown(p)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setShown(p); }}>
              <div className="ph"><img src={p.photo!} alt="" loading="lazy" /><span className="tag rank">N°{i + 1}</span>{p.soldOut ? <span className="outs">{soldOutText()}</span> : null}</div>
              <b>{p.name}</b>
              {soldText(p) ? <small>{soldText(p)}</small> : null}
              <div className="foot"><span className="price">{fmtMoney(p.price)}</span><AddControl p={p} /></div>
            </article>))}
          </div>
        </section> : null}

        {reviews?.items?.length ? <section>
          <h2 className="sec">{t('Avis des clients', 'Guest reviews')}<button type="button" onClick={() => go('avis')}>{t('Tout voir', 'See all')}</button></h2>
          <div className="hs">{reviews.items.slice(0, 6).map((r, i) => <ReviewCard key={i} r={r} compact />)}</div>
        </section> : null}

        <div className={`sticky${stuck ? ' stuck' : ''}`} ref={nav}>
          <label className="search"><Icon name="search" /><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={drinksOnly(menu) ? t('Rechercher une boisson…', 'Search a drink…') : t('Rechercher un plat, une boisson…', 'Search a dish, a drink…')} aria-label={t('Rechercher', 'Search')} /></label>
          <div className="tabs" role="tablist" ref={tabs}>{usable.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x.id === current} onClick={() => jump(x.id)}>{x.name}</button>)}</div>
        </div>
        <div ref={list} className="menu">
          {groups.map(({ cat, items }) => (
            <section key={cat.id} data-section={cat.id}>
              <h2 className="sec">{cat.name}<small>{items.length}</small></h2>
              <div className="card list">{items.map((p) => {
                const isPop = !p.soldOut && (menu.popular || []).slice(0, 5).includes(p.id);
                return (
                  <article key={p.id} className={`dish${p.soldOut ? ' out' : ''}`} tabIndex={0} role="button" aria-label={p.name} onClick={() => setShown(p)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setShown(p); }}>
                    <div className="ph">{p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <Icon name={isDrink(p) ? 'bar' : 'dish'} size={26} />}{p.soldOut ? <span className="outs">{soldOutText()}</span> : null}</div>
                    <div className="dish-text">
                      <b>{p.name}</b>
                      {p.description ? <p>{p.description}</p> : null}
                      {isPop || soldText(p) ? <div className="badges">{isPop ? <span className="tag">{t('Populaire', 'Popular')}</span> : null}{soldText(p) ? <small>{soldText(p)}</small> : null}</div> : null}
                      <div className="foot"><span className="price">{fmtMoney(p.price)}</span><AddControl p={p} /></div>
                    </div>
                  </article>);
              })}</div>
            </section>))}
          {!groups.length ? <Empty icon="search"><p>{term ? t('Aucun résultat.', 'No results.') : t('La carte est vide pour le moment.', 'The menu is empty for now.')}</p></Empty> : null}
        </div>
        <p className="hint">{t('Commande en ligne propulsée par Sika', 'Online ordering by Sika')}</p>
      </main>
      {venueOpen && g.cart.lines.length ? <div className="bar">
        <div className="bar-l"><span className="tot">{fmtMoney(g.total)}</span></div>
        <button className="b3" type="button" onClick={() => go('panier')}>{t('Voir le panier', 'View cart')}<span className="n">{g.count}</span></button>
      </div> : null}
      {shown ? <ProductSheet p={shown} onClose={() => setShown(null)} /> : null}
      {infos ? <InfoSheet onClose={() => setInfos(false)} /> : null}
    </div>
  );
}
