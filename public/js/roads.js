// The way along the streets, worked out on the phone from the streets the map has just drawn.
// No routing service: nobody else learns where the guest lives, and it costs nothing. It is the
// likely way of a motorbike, not turn-by-turn directions (one-way streets are not looked at).
// Pure: no page, no map (test/roads.test.js).
const COST = { motorway: 1, trunk: 0.9, primary: 0.9, secondary: 0.95, tertiary: 1, minor: 1.15, service: 1.5, track: 1.9 };
const CELL = 120; // metres, squares used to find what is close
const TOUCH = 4; // metres: two streets this close are joined (tiles round their points)
const REACH = 300; // metres: farther than that from any street, no way is given

export const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 111320;

/**
 * `features`: GeoJSON lines with a `class` (OpenMapTiles "transportation"); `around`: [[lng, lat]…]
 * the points the way must join (streets far from them are left out).
 * Returns { route(a, b), snap(p) }, or null without any street.
 */
export function roadNet(features, around) {
  const lng0 = around[0][0];
  const lat0 = around[0][1];
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const xy = (p) => [(p[0] - lng0) * kx, (p[1] - lat0) * 111320];
  const back = (x, y) => [lng0 + x / kx, lat0 + y / 111320];
  const pts = around.map(xy);
  const spread = Math.max(...pts.map((p) => Math.hypot(p[0], p[1])));
  const room = Math.max(600, spread * 0.45);
  const x0 = Math.min(...pts.map((p) => p[0])) - room; const x1 = Math.max(...pts.map((p) => p[0])) + room;
  const y0 = Math.min(...pts.map((p) => p[1])) - room; const y1 = Math.max(...pts.map((p) => p[1])) + room;

  // ---- the streets, cut in straight pieces
  const segs = [];
  const seen = new Set();
  for (const f of features) {
    const cost = COST[f.properties?.class];
    const g = f.geometry;
    if (!cost || !g) continue;
    for (const line of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) {
      for (let i = 1; i < line.length; i++) {
        const [ax, ay] = xy(line[i - 1]); const [bx, by] = xy(line[i]);
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.5 || Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue;
        // The same piece comes with each tile it touches.
        const key = [ax, ay, bx, by].map(Math.round).join();
        if (seen.has(key)) continue;
        seen.add(key);
        segs.push({ ax, ay, bx, by, len, cost, cuts: [0, 1] });
      }
    }
  }
  if (!segs.length) return null;

  // ---- which pieces are close to each other
  const cells = new Map();
  const cellsOf = (s, pad = 0) => {
    const out = [];
    const n = Math.max(1, Math.ceil(s.len / (CELL / 2)));
    const got = new Set();
    for (let i = 0; i <= n; i++) {
      const x = s.ax + ((s.bx - s.ax) * i) / n; const y = s.ay + ((s.by - s.ay) * i) / n;
      for (const dx of pad ? [-pad, pad] : [0]) for (const dy of pad ? [-pad, pad] : [0]) {
        const k = `${Math.floor((x + dx) / CELL)},${Math.floor((y + dy) / CELL)}`;
        if (!got.has(k)) { got.add(k); out.push(k); }
      }
    }
    return out;
  };
  segs.forEach((s, i) => { for (const k of cellsOf(s, TOUCH)) { const c = cells.get(k); if (c) c.push(i); else cells.set(k, [i]); } });
  /** The closest point of piece `s`: { t (0 to 1), d (metres) }. */
  const nearest = (s, x, y) => {
    const t = Math.max(0, Math.min(1, ((x - s.ax) * (s.bx - s.ax) + (y - s.ay) * (s.by - s.ay)) / (s.len * s.len)));
    return { t, d: Math.hypot(s.ax + (s.bx - s.ax) * t - x, s.ay + (s.by - s.ay) * t - y) };
  };
  // Crossings: where two pieces cut each other, or where one ends on the other.
  for (const list of cells.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const p = segs[list[i]]; const q = segs[list[j]];
      const rx = p.bx - p.ax; const ry = p.by - p.ay; const sx = q.bx - q.ax; const sy = q.by - q.ay;
      const det = rx * sy - ry * sx;
      if (Math.abs(det) > 1e-6) {
        const t = ((q.ax - p.ax) * sy - (q.ay - p.ay) * sx) / det;
        const u = ((q.ax - p.ax) * ry - (q.ay - p.ay) * rx) / det;
        if (t > 0 && t < 1 && u > 0 && u < 1) { p.cuts.push(t); q.cuts.push(u); continue; }
      }
      for (const [s, o] of [[p, q], [q, p]]) for (const [x, y] of [[s.ax, s.ay], [s.bx, s.by]]) { const n = nearest(o, x, y); if (n.d <= TOUCH && n.t > 0 && n.t < 1) o.cuts.push(n.t); }
    }
  }

  // ---- the net: crossings, and the pieces of street between them
  const nodes = [];
  const byPlace = new Map();
  const nodeAt = (x, y) => {
    const cx = Math.floor(x / TOUCH); const cy = Math.floor(y / TOUCH);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const id of byPlace.get(`${cx + i},${cy + j}`) || []) if (Math.hypot(nodes[id].x - x, nodes[id].y - y) <= TOUCH) return id;
    const k = `${cx},${cy}`;
    nodes.push({ x, y, to: [] });
    if (byPlace.has(k)) byPlace.get(k).push(nodes.length - 1); else byPlace.set(k, [nodes.length - 1]);
    return nodes.length - 1;
  };
  for (const s of segs) {
    s.stops = [...new Set(s.cuts)].sort((a, b) => a - b).map((t) => ({ t, id: nodeAt(s.ax + (s.bx - s.ax) * t, s.ay + (s.by - s.ay) * t) }));
    for (let i = 1; i < s.stops.length; i++) {
      const a = s.stops[i - 1].id; const b = s.stops[i].id;
      if (a === b) continue;
      const cost = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y) * s.cost;
      nodes[a].to.push([b, cost]); nodes[b].to.push([a, cost]);
    }
  }

  /** The nearest point on a street: { x, y, d, s, t }, or null when none is near. */
  const find = (p, reach = REACH) => {
    const [x, y] = xy(p);
    let best = null;
    const n = Math.ceil(reach / CELL);
    const cx = Math.floor(x / CELL); const cy = Math.floor(y / CELL);
    for (let r = 0; r <= n && !(best && best.d < (r - 1) * CELL); r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
      for (const id of cells.get(`${cx + i},${cy + j}`) || []) {
        const s = segs[id]; const near = nearest(s, x, y);
        if (near.d <= reach && (!best || near.d < best.d)) best = { d: near.d, s, t: near.t, x: s.ax + (s.bx - s.ax) * near.t, y: s.ay + (s.by - s.ay) * near.t };
      }
    }
    return best;
  };
  /** The crossings on each side of a point of a street. */
  const doors = (h) => {
    const i = Math.max(1, h.s.stops.findIndex((c) => c.t >= h.t));
    return [h.s.stops[i - 1], h.s.stops[i]].map((c) => ({ id: c.id, cost: Math.hypot(nodes[c.id].x - h.x, nodes[c.id].y - h.y) * h.s.cost }));
  };

  /** From `a` to `b` ([lng, lat]) along the streets: the points of the way, or null. */
  function route(a, b) {
    const from = find(a); const to = find(b);
    if (!from || !to) return null;
    const start = back(from.x, from.y); const end = back(to.x, to.y);
    const out = doors(from); const into = new Map();
    for (const d of doors(to)) into.set(d.id, Math.min(d.cost, into.get(d.id) ?? Infinity));
    if (from.s === to.s) {
      const same = out.every((d) => into.has(d.id));
      if (same) return [start, end];
    }
    // Dijkstra helped by the distance still to go (A*), with a small binary heap.
    const cost = new Map(); const prev = new Map(); const heap = [];
    const push = (it) => { let i = heap.push(it) - 1; while (i > 0) { const u = (i - 1) >> 1; if (heap[u][0] <= heap[i][0]) break; [heap[u], heap[i]] = [heap[i], heap[u]]; i = u; } };
    const pop = () => {
      const top = heap[0]; const last = heap.pop();
      if (heap.length) { heap[0] = last; for (let i = 0; ;) { let m = i; for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k][0] < heap[m][0]) m = k; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
      return top;
    };
    const left = (id) => Math.hypot(nodes[id].x - to.x, nodes[id].y - to.y) * 0.9;
    for (const d of out) if (d.cost < (cost.get(d.id) ?? Infinity)) { cost.set(d.id, d.cost); prev.set(d.id, null); push([d.cost + left(d.id), d.id, d.cost]); }
    let best = Infinity; let last = null;
    while (heap.length) {
      const [guess, id, c] = pop();
      if (guess >= best) break;
      if (c > cost.get(id)) continue;
      if (into.has(id) && c + into.get(id) < best) { best = c + into.get(id); last = id; }
      for (const [n, w] of nodes[id].to) { const k = c + w; if (k < (cost.get(n) ?? Infinity)) { cost.set(n, k); prev.set(n, id); push([k + left(n), n, k]); } }
    }
    if (last === null) return null;
    const way = [end];
    for (let id = last; id !== null; id = prev.get(id)) way.unshift(back(nodes[id].x, nodes[id].y));
    way.unshift(start);
    return way.filter((p, i) => !i || metres(way[i - 1], p) > 0.3);
  }
  return { route, snap: (p, reach) => { const f = find(p, reach); return f && back(f.x, f.y); }, size: segs.length };
}

export const wayLength = (way) => way.reduce((s, p, i) => (i ? s + metres(way[i - 1], p) : 0), 0);

/** What is left of `way` after `done` metres: { rest: points, from the place reached, heading: degrees from north }. */
export function along(way, done) {
  let left = Math.max(0, done);
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1], way[i]];
    const len = metres(a, b);
    if (left < len || i === way.length - 1) {
      const k = len ? Math.min(1, left / len) : 1;
      const at = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      return { rest: [at, ...way.slice(i)], heading: bearing(a, b) };
    }
    left -= len;
  }
  return { rest: way.slice(-1), heading: null };
}
const bearing = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
