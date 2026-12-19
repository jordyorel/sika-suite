// Guest journey, without an account. Two ways in, as in the current page:
//   #/qr/<module>/<companyId>/<tableKey>[/<screen>[/<key>]]  at a table
//   #/r/<slug>[/<screen>[/<key>]]                             public page: takeaway and delivery
import { useEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, errorText, request } from './lib/api';
import { enc, t } from './lib/core';
import { hasScan, saveVisit, setScan, tableScanned, visitPass, writeLink } from './lib/visit';
import { DemoEnded, Fatal, Guest, forgetMenu } from './guest';
import { Loading, Toasts, whenLangChanges } from './ui';
import './styles.css';

interface Where { parts: string[]; query: Record<string, string> }
function parseHash(): Where {
  const [path, query = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const safe = (p: string) => { try { return decodeURIComponent(p); } catch { return p; } };
  return { parts: path.split('/').filter(Boolean).map(safe), query: Object.fromEntries(new URLSearchParams(query)) };
}

type Failure = { message: string; ended?: boolean };
const failure = (err: unknown): Failure => ({ message: errorText(err), ended: err instanceof ApiError && err.code === 'demo_ended' });

/** Page of a table: at the table (scanned), or its link opened from elsewhere. */
function TableEntry({ parts, query }: Where) {
  const [mod, cid, tableId, screen = '', arg = ''] = parts;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const [failed, setFailed] = useState<Failure | null>(null);
  const path = `${mod}/${cid}/${tableId}`;
  const scan = !!tableId && hasScan(path);
  const [oldLink, setOldLink] = useState(false);
  const link = !scan && !oldLink && tableId && !visitPass(cid, tableId) ? query.s || '' : '';
  const scanned = scan || !!link;
  useEffect(() => {
    if (!scanned) return;
    request<{ pass: string; until: string; link: string }>(`/api/public/${enc(mod)}/${enc(cid)}/visit?table=${enc(tableId)}${link ? `&link=${enc(link)}` : ''}`).then((v) => {
      saveVisit(cid, { table: tableId, ...v });
      forgetMenu();
      setScan(null);
      again();
    }, (err) => { if (link && err instanceof ApiError && err.code === 'not_on_site') { writeLink(); setOldLink(true); } else setFailed(failure(err)); });
  }, [scanned, mod, cid, tableId]);
  if (!tableId) return <Fatal message={t('Lien invalide. Scannez à nouveau le QR code de votre table.', 'Invalid link. Please scan your table’s QR code again.')} />;
  if (failed) return failed.ended ? <DemoEnded /> : <Fatal message={failed.message} />;
  if (scanned) return <Loading />;
  const pass = visitPass(cid, tableId);
  return <Guest key={`${path}|${pass || ''}|${screen}|${arg}`} route={{ mod, cid, tableId: pass ? tableId : null, pass, tableLink: !pass, home: `#/qr/${enc(mod)}/${enc(cid)}/${enc(tableId)}`, screen, arg }} query={query} onPassLost={again} />;
}

/** Public page at a fixed address. */
interface Venue { module: string; companyId: string }
const venues = new Map<string, Venue>();
function VenueEntry({ parts, query }: Where) {
  const [slug = '', screen = '', arg = ''] = parts;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const [failed, setFailed] = useState<string | null>(null);
  const v = venues.get(slug);
  useEffect(() => {
    if (v) return;
    request<Venue>(`/api/public/venue/${enc(slug)}`).then((x) => { venues.set(slug, x); again(); }, (err) => setFailed(errorText(err)));
  }, [slug, v]);
  if (failed) return <Fatal message={failed} online />;
  if (!v) return <Loading />;
  return <Guest key={`${slug}|${screen}|${arg}`} route={{ mod: v.module, cid: v.companyId, tableId: null, pass: null, tableLink: false, home: `#/r/${enc(slug)}`, screen, arg }} query={query} onPassLost={again} />;
}

// A table's printed address (/t/…) or a venue's short one (/r/…), if the server ever opens this page there.
function readPath() {
  const path = /^\/(t|r)\/(.+?)\/?$/.exec(location.pathname);
  if (!path) return;
  if (path[1] === 't') tableScanned(path[2]);
  history.replaceState(null, '', `/app/#/${path[1] === 't' ? 'qr' : 'r'}/${path[2]}`);
}

// Each history entry of the journey knows its rank and the screen before it (back arrow, guest.tsx).
let step = -1;
let lastScreen = '';
function markStep({ parts }: { parts: string[] }) {
  if (history.state?.step == null) history.replaceState({ ...history.state, step: step + 1, from: lastScreen }, '');
  step = history.state?.step ?? step + 1; // Safari keeps no state for a page shown in a frame
  lastScreen = parts[parts[0] === 'qr' ? 4 : 2] || '';
}

function App() {
  const [where, setWhere] = useState(() => { const w = parseHash(); markStep(w); return w; });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    whenLangChanges(redraw);
    const onHash = () => { const w = parseHash(); markStep(w); setWhere(w); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const [first, ...rest] = where.parts;
  const props = { parts: rest, query: where.query };
  return <>
    {first === 'qr' ? <TableEntry key={rest.slice(0, 3).join('/')} {...props} /> : first === 'r' ? <VenueEntry key={rest[0]} {...props} />
      : <Fatal message={t('Lien invalide. Scannez à nouveau le QR code de votre table.', 'Invalid link. Please scan your table’s QR code again.')} />}
    <Toasts />
  </>;
}

readPath();
createRoot(document.getElementById('app')!).render(<App />);
