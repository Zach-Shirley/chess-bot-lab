// Small drawing helpers shared by the charts. Every number drawn comes from the training log or the net itself.
export const $ = (q, el = document) => el.querySelector(q);
export const el = (tag, attrs = {}, ...kids) => {
  const e = tag.startsWith('s:') ? document.createElementNS('http://www.w3.org/2000/svg', tag.slice(2)) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k.startsWith('aria-')) e.setAttribute(k, String(v)); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k);
  return e;
};
export const pct = x => { const p = x * 100; return p > 0 && p < 1 ? '<1%' : p < 100 && p > 99 ? '>99%' : Math.round(p) + '%'; };
export const big = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + ' million' : n >= 1000 ? Math.round(n / 1000) + ' thousand' : String(Math.round(n));
export const short = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(Math.round(n));

// Blue lifts the opinion, red lowers it, and near-black does nothing.
export function heat(v) {
  const t = Math.min(1, Math.abs(v)) ** 0.75, a = [34, 22, 26], b = v > 0 ? [92, 184, 240] : [240, 72, 82];
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(' ')})`;
}

/** Line chart with direct labels, a crosshair and a readout. lines: [{name, color, dash, pts:[[x,y]]}] */
export function lineChart(box, { lines, x, xTicks, xLabel, yTicks, yFmt = v => v, height = 260, label, mark }) {
  const W = Math.max(280, box.clientWidth), H = height, L = 44, R = W < 460 ? 78 : 104, T = 14, B = 40;
  const x0 = x(lines[0].pts[0][0]), x1 = x(lines[0].pts.at(-1)[0]), y0 = yTicks[0], y1 = yTicks.at(-1);
  const X = v => L + (x(v) - x0) / (x1 - x0 || 1) * (W - L - R), Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const svg = el('s:svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label });
  for (const v of yTicks) svg.append(el('s:line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('s:text', { x: L - 8, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' }, yFmt(v)));
  let used = -99; for (const [v, t] of xTicks) { const p = X(v); if (p < L - 1 || p > W - R + 1 || p - used < 44) continue; used = p; svg.append(el('s:text', { x: p, y: H - 20, class: 'tick', 'text-anchor': 'middle' }, t)); }
  svg.append(el('s:text', { x: (L + W - R) / 2, y: H - 3, class: 'tick', 'text-anchor': 'middle' }, xLabel));
  if (mark !== undefined) svg.append(el('s:line', { x1: X(mark), x2: X(mark), y1: T, y2: H - B, class: 'mark' }));
  const ends = lines.map(l => ({ l, y: Y(l.pts.at(-1)[1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
  for (const { l, y } of ends) {
    svg.append(el('s:path', { d: 'M' + l.pts.map(([a, b]) => `${X(a).toFixed(1)} ${Y(b).toFixed(1)}`).join('L'), fill: 'none', stroke: l.color, 'stroke-width': 2, 'stroke-dasharray': l.dash, 'stroke-linejoin': 'round' }));
    svg.append(el('s:circle', { cx: W - R + 10, cy: y, r: 4, fill: l.color }), el('s:text', { x: W - R + 19, y: y + 4, class: 'name' }, l.name));
  }
  const cross = el('s:line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' }), tip = el('div', { class: 'tip', hidden: true });
  svg.append(cross); box.replaceChildren(svg, tip);
  const pts = lines[0].pts, show = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width; let i = 0;
    pts.forEach((p, k) => { if (Math.abs(X(p[0]) - px) < Math.abs(X(pts[i][0]) - px)) i = k; });
    const cx = X(pts[i][0]); cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    tip.replaceChildren(el('b', {}, short(pts[i][0]) + ' positions'), ...lines.map(l => el('span', {}, el('i', { style: `background:${l.color}` }), `${l.name} ${yFmt(l.pts[i][1], true)}`)));
    tip.hidden = false; tip.style.left = Math.min(W - 160, Math.max(0, cx + 12)) + 'px';
  };
  svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}
