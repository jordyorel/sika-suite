import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent as RTouch } from 'react';
import { swipeAway } from './lib/swipe';
import { setLang, state, t, type Lang } from './lib/core';
import { directionsUrl } from './lib/maps';
import type { PayId, Point } from './lib/types';

/** Delivery: a motorbike, its rider and the delivery bag on their back (same drawing in public/js/ui.js). */
const MOTO = '<g stroke-width="1.7"><circle cx="4.7" cy="18.6" r="2.9"/><circle cx="19.3" cy="18.6" r="2.9"/><path d="M15.6 9.6l3.7 9M14.2 9.4l2.6-.5"/></g><g stroke-width="2.1"><path d="M11.6 8.1l3.4 1.7M9.6 12.6l3.5.9-.7 4"/></g><g fill="currentColor" fill-rule="evenodd" stroke="none"><path d="M12.4 1.4a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM13 3.3v1.1h1.8a2.5 2.5 0 0 0-.1-1.1z"/><path d="M9.9 6.5c1.2-.4 2.6.2 2.8 1.5.1.6 0 1.1-.2 1.6l-1.3 3.6H7.9z"/><path d="M3.7 4.2h3.4a1.3 1.3 0 0 1 1.3 1.3v4.2A1.3 1.3 0 0 1 7.1 11H3.7a1.3 1.3 0 0 1-1.3-1.3V5.5a1.3 1.3 0 0 1 1.3-1.3zM3.5 6.3v.8h3.8v-.8z"/><path d="M2.6 13.6c0-.6.5-1 1-1h8.2c1 0 1.4.7 2.2.7.9 0 1.4-.6 2.4-.9l1.2 3c-1.6.9-2.3 2-2.6 3.8H8.7c-.2-2.4-1.9-4-4.2-4-.8 0-1.9-.5-1.9-1.6z"/></g>';
const ICONS: Record<string, string> = {
  bag: 'M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2',
  table: 'M7.2 10.2h9.6M12 10.2v9M9.4 19.2h5.2M3 5.2v14M3 13.4h3.6v5.8M21 5.2v14M21 13.4h-3.6v5.8',
  info: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v5.5M12 7.6v.1',
  refresh: 'M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  pin: 'M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11zM12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  kitchen: 'M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM3 10h18M9 6c0-1 1-2 0-3M13 6c0-1 1-2 0-3',
  bar: 'M7 3h10l-1 9a4 4 0 0 1-8 0zM12 16v5M9 21h6',
  check: 'M5 12l5 5 9-10',
  home: 'M3 11 12 4l9 7M5 10v10h14V10',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  dish: 'M3 15h18M5 15a7 7 0 0 1 14 0M12 6v2',
  back: 'M21 12H4M11 4.5 3.5 12l7.5 7.5',
  next: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 6v12M6 12h12',
  minus: 'M6 12h12',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  search: 'M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-4-4',
  locate: 'M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v3M12 19v3M2 12h3M19 12h3',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  cart: 'M7.5 20a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M16.5 20a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 2-1.5L21 8H6.2',
  receipt: 'M5 3h14v18l-2.5-1.7L14 21l-2-1.7L10 21l-2.5-1.7L5 21zM9 8h6M9 12h6',
  clock: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3 2',
  route: 'M3 11l18-8-8 18-2-8-8-2z',
  lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
  user: 'M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 20c.6-3.4 3.4-5.5 7-5.5s6.4 2.1 7 5.5',
  cash: 'M4.5 6h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  mobile: 'M8.5 2h7A2.5 2.5 0 0 1 18 4.5v15a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 6 19.5v-15A2.5 2.5 0 0 1 8.5 2zM11 18h2',
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4',
  star: 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
};
export const isAndroid = /Android/i.test(navigator.userAgent);
export function Icon({ name, size = 20, style }: { name: string; size?: number; style?: CSSProperties }) {
  const box = { className: 'i', viewBox: '0 0 24 24', 'aria-hidden': true, style: { width: size, height: size, ...style } };
  return name === 'scooter' ? <svg {...box} dangerouslySetInnerHTML={{ __html: MOTO }} /> : <svg {...box}><path d={ICONS[name]} /></svg>;
}

const PAY_LOGO: Record<PayId, [string, string]> = { mtn: ['/img/pay/mtn.jpg', 'MTN'], airtel: ['/img/pay/airtel.svg', 'Airtel'], counter: ['/img/pay/cash.svg', ''] };
export const PayLogo = ({ id }: { id: PayId }) => <img className="paylogo" src={PAY_LOGO[id][0]} alt={PAY_LOGO[id][1]} />;

/* ---------- Short messages ---------- */
type Toast = { id: number; text: string; kind: 'ok' | 'err' };
let pushToast: (x: Toast) => void = () => {};
let toastId = 0;
export const toast = (text: string, kind: Toast['kind'] = 'ok') => pushToast({ id: ++toastId, text, kind });
export function Toasts() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    pushToast = (x) => {
      setList([x]); // one at a time
    };
    return () => { pushToast = () => {}; };
  }, []);
  return <div className="toasts" aria-live="assertive">{list.map((x) => <ToastRow key={x.id} toast={x} gone={() => setList((l) => l.filter((y) => y.id !== x.id))} />)}</div>;
}
function ToastRow({ toast: x, gone }: { toast: Toast; gone: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line
  useEffect(() => swipeAway(el.current!, x.kind === 'err' ? 5200 : 2800, gone), []);
  return <div ref={el} className={`toast ${x.kind}`} role="status">{x.text}</div>;
}

/* ---------- Language ---------- */
let onLang: () => void = () => {};
export const whenLangChanges = (fn: () => void) => { onLang = fn; };
export function LangSwitch() {
  const b = (code: Lang, text: string) => <button type="button" aria-pressed={state.lang === code} onClick={() => { setLang(code); onLang(); }}>{text}</button>;
  return <div className="lang" role="group" aria-label="Language">{b('fr', 'FR')}{b('en', 'EN')}</div>;
}

export const Loading = () => <div className="empty" role="status">{t('Chargement…', 'Loading…')}</div>;
export const Empty = ({ icon, children }: { icon: string; children: ReactNode }) => <div className="empty"><span className="ico"><Icon name={icon} /></span>{children}</div>;
export const Notice = ({ icon = 'bell', tone = '', children }: { icon?: string; tone?: string; children: ReactNode }) => <div className={`notice ${tone}`}><Icon name={icon} /><div>{children}</div></div>;

export function RouteLink({ point, className = 'btn' }: { point?: Point | null; className?: string }) {
  const url = directionsUrl(point);
  return url ? <a className={className} href={url} target="_blank" rel="noopener"><Icon name="route" size={18} />{t('Itinéraire', 'Directions')}</a> : null;
}
export function Stars({ value }: { value: number }) {
  const full = Math.round(Number(value) || 0);
  return <span className="stars" role="img" aria-label={t(`${value} sur 5`, `${value} out of 5`)}>{[1, 2, 3, 4, 5].map((i) => <span key={i} className={i <= full ? 'on' : ''}>★</span>)}</span>;
}
/** Buttons - quantity + */
export function Stepper({ qty, onMinus, onPlus, minusLabel, plusLabel, trash = true }: { qty: number; onMinus: () => void; onPlus: () => void; minusLabel: string; plusLabel: string; trash?: boolean }) {
  return (
    <div className="stepper" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label={minusLabel} onClick={onMinus}><Icon name={trash && qty <= 1 ? 'trash' : 'minus'} size={16} /></button>
      <span>{qty}</span>
      <button type="button" aria-label={plusLabel} onClick={onPlus}><Icon name="plus" size={16} /></button>
    </div>
  );
}

/* ---------- Window opened from the bottom ---------- */
let openSheets = 0;
export function useLockPage() {
  useLayoutEffect(() => {
    openSheets += 1;
    document.documentElement.classList.add('locked');
    return () => { openSheets -= 1; if (!openSheets) document.documentElement.classList.remove('locked'); };
  }, []);
}
/** The phone's back button closes the window instead of leaving the page. Returns the close function. */
export function useBackCloses(onClose: () => void, on = true) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const closed = useRef(false);
  useEffect(() => {
    if (!on) return undefined;
    closed.current = false;
    history.pushState({ sheet: true }, '', location.href);
    const onPop = () => { if (!closed.current) { closed.current = true; closeRef.current(); } };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed by the page itself (order paid meanwhile…): the extra history step goes away too.
      if (!closed.current && history.state?.sheet) { closed.current = true; history.back(); }
    };
  }, [on]);
  return () => closeRef.current();
}
export function Sheet({ label, onClose, back = false, photo, children }: { label: string; onClose: () => void; back?: boolean; photo?: string | null; children: ReactNode }) {
  useLockPage();
  const close = useBackCloses(onClose, back || isAndroid); // Android users close with the back gesture
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef({ y0: 0, dy: 0, t0: 0, ok: false, on: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    // Dragged down from its top to close (a non-passive listener: the page must not scroll).
    const el = box.current!;
    const move = (e: TouchEvent) => {
      const d = drag.current;
      if (!d.ok) return;
      d.dy = e.touches[0].clientY - d.y0;
      if (d.dy <= 0 && !d.on) { d.ok = false; return; }
      if ((e.target as Element).closest('input, textarea')) return;
      d.on = true;
      e.preventDefault();
      el.style.transition = 'none';
      el.style.transform = `translateY(${Math.max(0, d.dy)}px)`;
    };
    el.addEventListener('touchmove', move, { passive: false });
    return () => { document.removeEventListener('keydown', onKey); el.removeEventListener('touchmove', move); };
    // eslint-disable-next-line
  }, []);
  const start = (e: RTouch) => { drag.current = { y0: e.touches[0].clientY, dy: 0, t0: Date.now(), ok: box.current!.scrollTop <= 0, on: false }; };
  const end = () => {
    const d = drag.current;
    if (!d.on) return;
    d.on = false;
    const el = box.current!;
    const leaving = d.dy > 110 || (d.dy > 40 && Date.now() - d.t0 < 250);
    el.style.transition = 'transform .18s ease';
    el.style.transform = leaving ? 'translateY(110%)' : '';
    if (leaving) setTimeout(close, 170);
  };
  return (
    <div className="ov" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="ps" ref={box} role="dialog" aria-modal="true" aria-label={label} onTouchStart={start} onTouchEnd={end}>
        <div className="grab" />
        {photo ? <img className="ps-photo" src={photo} alt={label} /> : null}
        <button className="ib f ps-close" type="button" aria-label={t('Fermer', 'Close')} onClick={close}><Icon name="close" /></button>
        {children}
      </div>
    </div>
  );
}
