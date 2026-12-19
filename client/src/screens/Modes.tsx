import { fmtMoney, t } from '../lib/core';
import { fmtKm } from '../lib/maps';
import type { Mode } from '../lib/types';
import { useGuest, type GuestCtx } from '../guest';
import { Icon } from '../ui';

const MODE_ICON: Record<Mode, string> = { table: 'table', takeaway: 'bag', delivery: 'scooter' };
const modeName = (m: Mode, online: boolean) => ({
  table: t('Sur place', 'For here'),
  takeaway: online ? t('Je passe la chercher', 'I’ll pick it up') : t('À emporter', 'Takeaway'),
  delivery: t('Livraison', 'Delivery'),
}[m]);

/** Way to order: every choice is shown and can be tapped. */
export function ModeTiles() {
  const { modes, mode, modeOpen, setMode, online } = useGuest();
  return (
    <div className={`modes n${modes.length}`} role="radiogroup" aria-label={t('Mode de commande', 'Order type')}>
      {modes.map((m) => (
        <button key={m} className={`mode${modeOpen(m) ? '' : ' off'}`} type="button" role="radio" aria-checked={m === mode} onClick={() => { if (m !== mode) setMode(m); }}>
          <span className="mi"><Icon name={MODE_ICON[m]} size={34} /></span>{modeName(m, online)}
        </button>
      ))}
    </div>
  );
}

function deliveryRange({ byDistance, info, zones }: GuestCtx) {
  const from = (lo: number) => (lo ? t(`livraison dès ${fmtMoney(lo)}`, `delivery from ${fmtMoney(lo)}`) : t('livraison offerte', 'free delivery'));
  if (byDistance) {
    const tiers = info.tiers || [];
    if (!tiers.length) return '';
    const max = fmtKm(tiers[tiers.length - 1].km);
    return [t(`jusqu’à ${max}`, `up to ${max}`), from(Math.min(...tiers.map((x) => x.fee)))].join(' · ');
  }
  if (!zones.length) return '';
  const mins = zones.map((x) => x.minutes).filter(Boolean);
  const prep = info.prepMinutes || 0;
  return [mins.length ? `${prep + Math.min(...mins)}–${prep + Math.max(...mins)} min` : '', from(Math.min(...zones.map((x) => x.fee)))].filter(Boolean).join(' · ');
}

/** One line under the choices: what the chosen way means. */
export function ModeInfo() {
  const g = useGuest();
  const { menu, mode, online, info } = g;
  const name = menu.company.name;
  const open = g.modeOpen(mode);
  const text = !open
    ? mode === 'delivery'
      ? t(`${name} ne livre pas encore. Vous pouvez commander et passer la chercher.`, `${name} does not deliver yet. You can order and pick it up.`)
      : t(`${name} ne propose pas encore la commande à emporter en ligne.`, `${name} does not offer online takeaway yet.`)
    : mode === 'delivery' ? deliveryRange(g) || t('Livraison à domicile', 'Home delivery')
      : mode === 'table' ? t('Servi à votre table, vous réglez quand vous voulez.', 'Served at your table, pay whenever you like.')
        : online ? t(`Commandez maintenant, elle est prête en ~${info.prepMinutes} min : vous n’avez plus qu’à passer la chercher.`, `Order now, it’s ready in ~${info.prepMinutes} min: just drop by to collect it.`)
          : t('Emballée et remise au comptoir quand elle est prête.', 'Packed and handed over at the counter when ready.');
  return <p className={`modeinfo${open ? '' : ' off'}`}><Icon name={open ? MODE_ICON[mode] : 'bell'} size={18} /><span>{text}</span></p>;
}
