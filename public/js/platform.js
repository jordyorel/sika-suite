// Which system the phone runs, for every page of Sika (management, guest pages and /app/):
// <html class="android"> or <html class="ios">, read by the styles. On Android, buttons also
// answer the finger with the system's ripple.
const ua = navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isAndroid) document.documentElement.classList.add('android');
else if (isIOS) document.documentElement.classList.add('ios');

if (isAndroid && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let wave = null;
  const leave = () => {
    const w = wave;
    wave = null;
    if (!w) return;
    w.style.opacity = '0';
    setTimeout(() => w.remove(), 250);
  };
  document.addEventListener('pointerdown', (e) => {
    leave();
    if (e.pointerType !== 'touch' || !e.target.closest) return;
    const host = e.target.closest('button, a[href], [role="button"], label.chip');
    if (!host || host.disabled) return;
    const style = getComputedStyle(host);
    if (style.display === 'inline') return; // a link inside a sentence
    const box = host.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const r = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
    // Drawn over the button, outside it: nothing changes in the page (React pages included).
    wave = document.createElement('span');
    wave.setAttribute('aria-hidden', 'true');
    wave.style.cssText = `position:fixed;z-index:999;pointer-events:none;overflow:hidden;transition:opacity .25s;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;border-radius:${style.borderRadius};color:${style.color}`;
    const drop = document.createElement('i');
    drop.style.cssText = `position:absolute;left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:currentColor;opacity:.14`;
    wave.append(drop);
    document.body.append(wave);
    drop.animate([{ transform: 'scale(.15)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
  }, { passive: true });
  // Let go, or the finger scrolls the page.
  document.addEventListener('pointerup', () => setTimeout(leave, 120), { passive: true });
  document.addEventListener('pointercancel', leave, { passive: true });
}
