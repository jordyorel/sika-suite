// Phone: the side menu follows the finger. From the left edge to the right it opens; with the menu
// open, a slide to the left closes it (a tap beside it too, see the overlay in app.js).
// Android keeps both edges for its own "back" (see back.js): there, the menu opens with its buttons only.
import { isInstalled } from './install.js';
import { isAndroid, isIOS } from './platform.js';

const ZONE = 48;        // px from the left edge where the opening slide may start
const SYSTEM_EDGE = 20; // px the phone keeps for its own "previous page" slide

/** A row already scrolled sideways under the finger keeps its own movement. */
function scrolledSideways(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) if (n.scrollLeft > 0) return true;
  return false;
}

/** Listens to the slides for this menu; returns the function that stops listening. */
export function swipeMenu({ sidebar, overlay, toggle }) {
  const phone = matchMedia('(max-width: 900px)');
  // In the installed app the edge belongs to the menu. In a Safari tab it stays Safari's "previous page".
  const ownsEdge = isIOS && isInstalled();
  const safariEdge = isIOS && !ownsEdge;
  let g = null;

  function start(e) {
    if (g) { settle(g.wasOpen); return; } // a second finger: not a slide
    if (e.touches.length !== 1 || !phone.matches || document.querySelector('.modal-overlay')) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const wasOpen = sidebar.classList.contains('open');
    if (!wasOpen) {
      if (isAndroid) return;
      if (x > ZONE || (safariEdge && x < SYSTEM_EDGE)) return;
      if (e.target.closest('input[type="range"]') || scrolledSideways(e.target)) return;
    }
    // Refusing the touch is the only way to stop iOS from going back a page; tap and scroll are then done here.
    const held = !wasOpen && ownsEdge && x <= SYSTEM_EDGE && e.cancelable;
    if (held) e.preventDefault();
    g = { x, y, lastX: x, lastY: y, lastT: e.timeStamp, speed: 0, axis: null, wasOpen, held, target: e.target, width: sidebar.offsetWidth };
  }

  function move(e) {
    if (!g) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const dx = x - g.x;
    const dy = y - g.y;
    if (!g.axis) {
      if (Math.hypot(dx, dy) < 8) return;
      const toMenu = g.wasOpen ? dx < 0 : dx > 0;
      g.axis = toMenu && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'y' && !g.held) { g = null; return; } // ordinary scrolling
      if (g.axis === 'x') { sidebar.style.transition = 'none'; overlay.classList.remove('hidden'); }
    }
    if (g.axis === 'y') {
      window.scrollBy(0, g.lastY - y);
    } else {
      if (e.cancelable) e.preventDefault();
      const shown = Math.max(0, Math.min(g.width, (g.wasOpen ? g.width : 0) + dx));
      sidebar.style.transform = `translateX(${shown - g.width}px)`;
      overlay.style.opacity = String(shown / g.width);
      g.speed = (x - g.lastX) / Math.max(1, e.timeStamp - g.lastT);
      g.shown = shown;
    }
    g.lastX = x; g.lastY = y; g.lastT = e.timeStamp;
  }

  function end(e) {
    if (!g) return;
    if (g.axis === 'x') {
      // Held still before letting go: the position decides, not the earlier speed.
      const speed = e.timeStamp - g.lastT > 100 ? 0 : g.speed;
      settle(Math.abs(speed) > 0.3 ? speed > 0 : g.shown > g.width / 2);
      return;
    }
    const { held, axis, target } = g;
    g = null;
    if (held && !axis) { target.focus?.(); target.click?.(); }
  }

  function settle(open) {
    const dragged = g?.axis === 'x';
    g = null;
    if (!dragged) return;
    sidebar.style.transition = '';
    sidebar.style.transform = '';
    overlay.style.opacity = '';
    toggle(open);
  }
  const cancel = () => { if (g) settle(g.wasOpen); };

  document.addEventListener('touchstart', start, { passive: false });
  document.addEventListener('touchmove', move, { passive: false });
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', cancel);
  return () => {
    document.removeEventListener('touchstart', start);
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', cancel);
  };
}
