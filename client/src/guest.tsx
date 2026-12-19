// One screen of the journey: the venue's menu (kept in memory), the cart of this phone, and what
// the chosen way of ordering allows. Mounted again at each change of screen.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorText, request } from './lib/api';
import { enc, readJson, removeKey, state, t, writeJson } from './lib/core';
import { quoteDelivery } from './lib/maps';
import { applyTheme } from './lib/theme';
import type { Cart, Menu, Mode, OnlineInfo, PayId, Product, Reviews, SentOrder, Theme } from './lib/types';
import { PAGE_ID, forgetVisit, phoneId, saveVisit, visitOf, writeLink } from './lib/visit';
import { Icon, Loading, toast } from './ui';
import { Home } from './screens/Home';
import { CartScreen } from './screens/Cart';
import { Track } from './screens/Track';
import { Orders } from './screens/Orders';
import { ReviewsScreen } from './screens/Reviews';

const MENU_TTL = 30_000; // older than this, the menu is checked again while it stays on screen
const HERE_EVERY = 60_000; // a guest at a table: the venue is told that the page is still open
let hereAt = 0;
let hereFor = '';
const MENU_POLL = 20_000; // while the menu or the cart stays on screen: an item sold out is marked by itself
const MENU_MAX = 15 * 60_000; // older than this, it is loaded again before anything is shown
let menuCache: { key: string; at: number; data: Menu } | null = null;
export const forgetMenu = () => { menuCache = null; };
const modeTouched = new Set<string>(); // venues where the guest picked a way to order since the page opened
let reviewsCache: Reviews | null = null;

export interface Route { mod: string; cid: string; tableId: string | null; pass: string | null; tableLink: boolean; home: string; screen: string; arg: string }

// Live preview from the "Apparence" settings page (same origin only).
let previewTheme: Theme | null = null;
let lastTheme: Theme = {};
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'sika-theme') return;
  previewTheme = e.data.theme || null;
  applyTheme(previewTheme || lastTheme);
});

export const soldOutText = () => t('Épuisé', 'Sold out');
export const leftText = (n: number) => t(`Il n’en reste que ${n}.`, `Only ${n} left.`);

function makeGuest(route: Route, query: Record<string, string>, menu: Menu, cart: Cart, setCart: (c: Cart) => void, onPassLost: () => void, refreshMenu: () => Promise<void>) {
  const { mod, cid, tableId, home } = route;
  const online = !tableId;
  const info: OnlineInfo = menu.online || {};
  const api = `/api/public/${enc(mod)}/${enc(cid)}`;
  const { modes, modeKey, modeOpen, touchKey } = modesOf(route, menu);
  const venueOpen = online ? !!(info.enabled && info.open) : menu.ordering;
  const mode = cart[modeKey] as Mode;
  const productById = new Map(menu.products.map((p) => [p.id, p]));
  const keys = keysOf(route);

  /** Change the cart; `lines` changes also drop the key of an order that failed to leave. */
  const update = (patch: Partial<Cart>) => {
    const next = { ...cart, ...patch };
    writeJson(keys.cart, next);
    if (patch.lines) removeKey(keys.pending);
    setCart(next);
  };
  const qtyOf = (pid: string) => cart.lines.filter((l) => l.productId === pid).reduce((s, l) => s + l.qty, 0);
  /** Can `n` more be added? If not, the guest is told why. */
  const canAdd = (p: Product | undefined, n = 1) => {
    if (!p || p.soldOut) { toast(t(`${p?.name || ''} est épuisé.`, `${p?.name || ''} is sold out.`), 'err'); return false; }
    if (p.left != null && qtyOf(p.id) + n > p.left) { toast(leftText(p.left), 'err'); return false; }
    return true;
  };
  const byDistance = info.pricing === 'distance';
  const zones = info.zones || [];
  const zoneId = cart.zoneId || (zones.length === 1 ? zones[0].id : undefined); // one area: nothing to choose
  const zone = byDistance ? null : zones.find((z) => z.id === zoneId) || null;
  const quote = byDistance ? quoteDelivery(info.origin, info.tiers, cart.loc) : null;
  const orders = () => readJson<SentOrder[]>(keys.orders, []);

  return {
    route, query, menu, info, api, online, home, keys, cart, update, productById, onPassLost, refreshMenu, canAdd,
    modes, mode, modeOpen, venueOpen, onSiteOnly: menu.company.profile?.type === 'nightclub',
    /** Why nothing can be ordered from elsewhere right now. */
    awayText: () => (menu.company.profile?.type === 'nightclub' ? t('Scannez le QR code de votre table pour commander.', 'Scan the QR code on your table to order.')
      : info.enabled ? t('Établissement fermé : vous pourrez commander dès l’ouverture.', 'Closed now: you can order as soon as it opens.')
        : t('La commande à distance n’est pas disponible ici. Sur place, scannez le QR code de votre table.', 'Remote ordering is not available here. On site, scan the QR code on your table.')), canOrder: venueOpen && modeOpen(mode), away: mode !== 'table',
    setMode: (m: Mode) => { modeTouched.add(touchKey); update({ [modeKey]: m }); },
    /** Name and phone are required when the order leaves the table. */
    byDistance, zones, zone, zoneId, quote,
    fee: mode !== 'delivery' ? 0 : byDistance ? (quote && !quote.out ? quote.fee : 0) : zone?.fee || 0,
    count: cart.lines.reduce((s, l) => s + l.qty, 0),
    total: cart.lines.reduce((s, l) => s + (productById.get(l.productId)?.soldOut ? 0 : l.qty * (productById.get(l.productId)?.price || 0)), 0),
    /** The cart asks for more than what is left at the venue. */
    tooMany: (p: Product) => !!p.soldOut || (p.left != null && qtyOf(p.id) > p.left),
    qtyOf,
    add(productId: string, qty = 1, note = ''): boolean {
      if (!canAdd(productById.get(productId), qty)) return false;
      const lines = cart.lines.map((l) => ({ ...l }));
      const line = lines.find((l) => l.productId === productId && (l.note || '') === note);
      if (line) line.qty = Math.min(99, line.qty + qty); else lines.push({ productId, qty, note });
      update({ lines });
      return true;
    },
    removeOne(productId: string) {
      const idx = cart.lines.map((l) => l.productId).lastIndexOf(productId);
      if (idx >= 0) this.setQty(idx, cart.lines[idx].qty - 1);
    },
    setQty(idx: number, qty: number) {
      update({ lines: qty < 1 ? cart.lines.filter((_, i) => i !== idx) : cart.lines.map((l, i) => (i === idx ? { ...l, qty: Math.min(99, qty) } : l)) });
    },
    myOrders: orders,
    recentOrders: () => orders().filter((o) => Date.now() - new Date(o.at).getTime() < 12 * 3600e3),
    go: (sub = '') => { location.hash = sub ? `${home}/${sub}` : home; },
    // The arrow returns to the screen the guest came from; to the menu when there is none, or once
    // the order has left the cart (steps marked in main.tsx).
    back: () => { if (history.state?.step > 0 && history.state.from !== 'panier') history.back(); else location.hash = home; },
    popular: (menu.popular || []).map((id) => productById.get(id)).filter((p): p is Product => !!p?.photo),
    async loadReviews(force = false): Promise<Reviews | null> {
      if (reviewsCache && reviewsCache.cid === cid && !force) return reviewsCache;
      try { reviewsCache = { ...(await request<Reviews>(`${api}/reviews`)), cid }; return reviewsCache; } catch { return null; }
    },
    forgetReviews() { reviewsCache = null; },
  };
}
export type GuestCtx = ReturnType<typeof makeGuest>;
const Ctx = createContext<GuestCtx | null>(null);
export const useGuest = () => useContext(Ctx)!;

const keysOf = ({ mod, cid }: Route) => ({ cart: `sika-cart:${mod}:${cid}`, orders: `sika-orders:${mod}:${cid}`, pending: `sika-pending:${mod}:${cid}` });
/** Public page: delivery or "I pick it up". At a table: eat in, takeaway or delivery. */
function modesOf(route: Route, menu: Menu) {
  const online = !route.tableId;
  const onSiteOnly = menu.company.profile?.type === 'nightclub'; // no delivery, no takeaway: nothing to choose
  const modes: Mode[] = onSiteOnly ? ['table'] : online ? ['delivery', 'takeaway'] : ['table', 'takeaway', 'delivery'];
  const modeOpen = (m: Mode) => (m === 'table' ? !online : online ? !!menu.online?.[m] : !!menu.tableModes?.[m]);
  const modeKey: 'mode' | 'tableMode' = online ? 'mode' : 'tableMode';
  return { modes, modeOpen, modeKey, touchKey: keysOf(route).cart + modeKey };
}
/** The cart kept on this phone, brought up to date with the menu and the table scanned last. */
function readCart(route: Route, menu: Menu): Cart {
  const cart = readJson<Cart>(keysOf(route).cart, { lines: [], name: '' });
  const known = new Set(menu.products.map((p) => p.id));
  cart.tableId = route.tableId;
  cart.lines = (cart.lines || []).filter((l) => known.has(l.productId));
  const { modes, modeOpen, modeKey, touchKey } = modesOf(route, menu);
  // The way chosen last on this phone, else the first one that works. At a table, a new visit
  // always starts on "Sur place".
  if (!modes.includes(cart[modeKey] as Mode) || ((route.tableId || !cart.lines.length) && !modeTouched.has(touchKey))) cart[modeKey] = modes.find(modeOpen) || modes[0];
  return cart;
}

export function Guest({ route, query, onPassLost }: { route: Route; query: Record<string, string>; onPassLost: () => void }) {
  const cacheKey = `${route.mod}/${route.cid}/${route.tableId || 'online'}`;
  const [menu, setMenu] = useState<Menu | null>(() => (menuCache?.key === cacheKey && Date.now() - menuCache.at <= MENU_MAX ? menuCache.data : null));
  const [failed, setFailed] = useState<{ message: string; ended: boolean } | null>(null);
  useEffect(() => {
    const cached = menuCache?.key === cacheKey && menu ? menuCache : null;
    if (cached && Date.now() - cached.at <= MENU_TTL) return undefined;
    let left = false;
    if (cached) cached.at = Date.now();
    request<Menu>(`/api/public/${enc(route.mod)}/${enc(route.cid)}/menu${route.tableId ? `?table=${enc(route.tableId)}` : ''}`, route.pass ? { headers: { 'X-Sika-Visit': route.pass } } : {}).then((data) => {
      const same = cached && JSON.stringify(cached.data) === JSON.stringify(data);
      if (!same) menuCache = { key: cacheKey, at: Date.now(), data };
      if (!same && !left) setMenu(data);
    }, (err) => {
      const ended = err instanceof ApiError && err.code === 'demo_ended';
      if (cached && !ended) { cached.at = Date.now() - MENU_TTL; return; } // no network: tried again at the next screen
      if (!left) setFailed({ message: errorText(err), ended });
    });
    return () => { left = true; };
    // eslint-disable-next-line
  }, []);

  const load = () => request<Menu>(`/api/public/${enc(route.mod)}/${enc(route.cid)}/menu${route.tableId ? `?table=${enc(route.tableId)}` : ''}`, route.pass ? { headers: { 'X-Sika-Visit': route.pass } } : {});
  const refreshMenu = async () => {
    try {
      const data = await load();
      if (menuCache?.key !== cacheKey) return;
      if (route.tableId && !data.onSite) { menuCache.at = Date.now() - MENU_TTL - 1; return; } // the scan is too old: seen at the next screen
      menuCache.at = Date.now();
      if (JSON.stringify(menuCache.data) === JSON.stringify(data)) return;
      menuCache.data = data;
      setMenu(data);
    } catch { /* no network: tried again */ }
  };
  useEffect(() => {
    if (!route.tableId || !route.pass) return undefined;
    const { tableId, pass, cid } = route;
    const url = `/api/public/${enc(route.mod)}/${enc(cid)}/here`;
    const me = { tableId, visit: pass, phone: phoneId(), page: PAGE_ID };
    let on = true;
    writeLink(visitOf(cid)?.link);
    const here = () => {
      if (document.hidden || (hereFor === tableId && Date.now() - hereAt < HERE_EVERY - 5000)) return;
      hereAt = Date.now();
      hereFor = tableId;
      request<{ link?: string }>(url, { body: me }).then(({ link }) => {
        const v = visitOf(cid);
        if (!link || v?.table !== tableId) return;
        saveVisit(cid, { ...v, link });
        if (on) writeLink(link);
      }).catch(() => {});
    };
    // The page is closed: the table is free again at once (a screen that only goes dark says nothing).
    const bye = () => { hereFor = ''; navigator.sendBeacon?.(url, new Blob([JSON.stringify({ ...me, left: true })], { type: 'application/json' })); };
    here();
    const beat = setInterval(here, HERE_EVERY);
    document.addEventListener('visibilitychange', here);
    window.addEventListener('pagehide', bye);
    window.addEventListener('pageshow', here);
    return () => {
      on = false;
      clearInterval(beat); document.removeEventListener('visibilitychange', here);
      window.removeEventListener('pagehide', bye); window.removeEventListener('pageshow', here);
    };
  }, [cacheKey, route.pass]);
  const watching = !route.screen || route.screen === 'panier';
  useEffect(() => {
    if (!watching) return undefined;
    const look = () => { if (!document.hidden) refreshMenu(); };
    const timer = setInterval(look, MENU_POLL);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [watching, cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The server no longer accepts the pass (too old): same page, as from elsewhere.
  const passLost = !!route.tableId && !!menu && !menu.onSite;
  useEffect(() => { if (passLost) { forgetVisit(route.cid); onPassLost(); } }, [passLost]);

  if (failed) return failed.ended ? <DemoEnded /> : <Fatal message={failed.message} online={!route.tableId} />;
  if (!menu || passLost) return <Loading />;
  return <GuestScreen route={route} query={query} menu={menu} onPassLost={onPassLost} refreshMenu={refreshMenu} />;
}

function GuestScreen({ route, query, menu, onPassLost, refreshMenu }: { route: Route; query: Record<string, string>; menu: Menu; onPassLost: () => void; refreshMenu: () => Promise<void> }) {
  state.currency = menu.company.currency;
  const [cart, setCart] = useState(() => readCart(route, menu));
  // Dishes taken off the menu meanwhile leave the cart.
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else setCart(readCart(route, menu)); }, [menu]);
  useLayoutEffect(() => { window.scrollTo(0, 0); }, []);
  useLayoutEffect(() => {
    document.title = menu.company.name;
    lastTheme = menu.company.theme || { primary: menu.company.accentColor };
    applyTheme(previewTheme || lastTheme);
  }, [menu]);
  const guest = makeGuest(route, query, menu, cart, setCart, onPassLost, refreshMenu);
  const { screen, arg } = route;
  const page = useMemo(() => (screen === 'panier' ? 'cart' : screen === 'suivi' && arg ? 'track' : screen === 'commandes' ? 'orders' : screen === 'avis' ? 'reviews' : 'home'), [screen, arg]);
  return (
    <Ctx.Provider value={guest}>
      {page === 'cart' ? <CartScreen /> : page === 'track' ? <Track orderKey={arg} /> : page === 'orders' ? <Orders /> : page === 'reviews' ? <ReviewsScreen /> : <Home />}
    </Ctx.Provider>
  );
}

/** Title bar of every screen but the first. */
export function TopBar({ title, withCart = true }: { title: string; withCart?: boolean }) {
  const { back, menu } = useGuest();
  return (
    <header className="top">
      <button className="ib go-back" type="button" aria-label={t('Retour', 'Back')} onClick={back}><Icon name="back" /></button>
      <div className="top-title"><h1>{title}</h1><small>{menu.company.name}</small></div>
      {withCart ? <CartButton /> : null}
    </header>
  );
}
export function CartButton() {
  const { go, count } = useGuest();
  return <button className="ib f cartbtn" type="button" aria-label={t('Mon panier', 'My cart')} onClick={() => go('panier')}><Icon name="cart" />{count ? <span className="count">{count}</span> : null}</button>;
}
/** The venue's logo, or its initial on its colour. */
export function VenueLogo({ size = 34 }: { size?: number }) {
  const c = useGuest().menu.company;
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.29), fontSize: Math.round(size * 0.42) };
  return c.logo ? <img className="blogo" style={style} src={c.logo} alt="" /> : <span className="blogo" style={style} aria-hidden="true">{(c.name || '?').replace(/^(le|la|les|l')\s*/i, '').slice(0, 1).toUpperCase()}</span>;
}
export const payName = (id: PayId) => (id === 'mtn' ? 'MTN MoMo' : 'Airtel Money');

const Centered = ({ icon, children }: { icon: string; children: ReactNode }) => <div className="page"><div className="empty full"><span className="ico"><Icon name={icon} /></span>{children}</div></div>;
/** A QR code of a demo copy that was deleted: say so kindly. */
export const DemoEnded = () => (
  <Centered icon="clock">
    <h1>{t('Cette démo est terminée', 'This demo is over')}</h1>
    <p>{t('Chaque démo Sika dure quelques heures. Demandez un nouveau QR code à la personne qui vous la présente.', 'Each Sika demo lasts a few hours. Ask the person showing it for a new QR code.')}</p>
  </Centered>
);
export const Fatal = ({ message, online = false }: { message: string; online?: boolean }) => (
  <Centered icon="lock">
    <h1>{message}</h1>
    <p>{online
      ? t('Vérifiez l’adresse de la page, ou contactez directement l’établissement.', 'Check the page address, or contact the venue directly.')
      : t('Scannez à nouveau le QR code posé sur votre table. S’il ne fonctionne toujours pas, un membre du personnel peut prendre votre commande.', 'Scan the QR code on your table again. If it still does not work, a member of staff can take your order.')}</p>
    <button className="btn primary" type="button" onClick={() => location.reload()}>{t('Réessayer', 'Try again')}</button>
  </Centered>
);
