/**
 * A message at the top of the screen: the finger (or the mouse) sends it away upwards, a two-finger
 * slide on a trackpad too. It leaves by itself after `ms`, but never while it is held.
 * Same behaviour as swipeAway in /js/ui.js (staff app). Returns the function that stops everything.
 */
export function swipeAway(el: HTMLElement, ms: number, gone: () => void) {
  let y0: number | null = null;
  let dy = 0;
  let t0 = 0;
  let leaving = false;
  let last: number | undefined;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    el.style.transition = 'transform .2s ease-in, opacity .2s';
    el.style.transform = 'translateY(-160%)';
    el.style.opacity = '0';
    last = window.setTimeout(gone, 200);
  };
  let timer = window.setTimeout(leave, ms);
  const down = (e: PointerEvent) => {
    if (leaving || e.button) return;
    y0 = e.clientY; dy = 0; t0 = Date.now();
    clearTimeout(timer);
    el.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (y0 == null || leaving) return;
    dy = e.clientY - y0;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy < 0 ? dy : Math.min(dy / 4, 12)}px)`;
  };
  const up = () => {
    if (y0 == null || leaving) return;
    y0 = null;
    if (dy < -28 || (dy < -10 && Date.now() - t0 < 250)) { leave(); return; }
    el.style.transition = 'transform .2s ease';
    el.style.transform = '';
    timer = window.setTimeout(leave, Math.min(ms, 2500));
  };
  const wheel = (e: WheelEvent) => { e.preventDefault(); if (e.deltaY > 8) leave(); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  return () => { clearTimeout(timer); clearTimeout(last); };
}
