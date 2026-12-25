// Line icons, the app icon and the menu bar icon.
const PATHS = {
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0', close: 'M6 6l12 12M18 6 6 18', back: 'M14.5 5.5 8 12l6.5 6.5',
  folder: 'M3 6h6l2 2.5h10V19H3z', terminal: 'M3 5h18v14H3zM7 9.5l3 2.5-3 2.5M12.5 15H17', stop: 'M7 7h10v10H7z', warn: 'M12 4 2.8 20h18.4zM12 10v4.5M12 17.2v.3', open: 'M9 6l6 6-6 6',
};
const NS = 'http://www.w3.org/2000/svg';
export const svg = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
export const icon = (name) => svg('svg', { class: 'k-svg', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: PATHS[name] }));

const NIGHT = '#0b1026', INK = '#04060f', PINK = '#ff5fa2', CREAM = '#eadfc8', SHADE = '#a08c68';

/** A length of rope along a curve, with the twist drawn as short slanted strokes. at(t) gives the point for t from 0 to 1. */
function rope(g, at, from, to, wide) {
  const line = (w, c) => { g.beginPath(); for (let t = from; t <= to + 1e-6; t += 0.01) g.lineTo(...at(t)); g.lineWidth = w; g.strokeStyle = c; g.stroke(); };
  g.lineCap = 'butt'; g.lineJoin = 'round'; line(wide + 12, INK); line(wide, CREAM);
  g.lineWidth = 5; g.strokeStyle = SHADE; g.lineCap = 'round';
  for (let t = from + 0.015; t < to; t += 0.042) {
    const [x, y] = at(t), [x2, y2] = at(t + 0.01), d = Math.atan2(y2 - y, x2 - x), h = wide / 2 - 3;
    g.beginPath(); g.moveTo(x + Math.cos(d + 2) * h, y + Math.sin(d + 2) * h); g.lineTo(x + Math.cos(d - 1.1) * h, y + Math.sin(d - 1.1) * h); g.stroke();
  }
}
/** A climbing rope through a pink ring. The rope goes in behind the ring and comes out in front of it. */
export function drawIcon(g, size) {
  g.scale(size / 256, size / 256);
  g.beginPath(); g.roundRect(20, 20, 216, 216, 48); g.fillStyle = NIGHT; g.fill(); g.clip();
  const bend = (t) => { const u = 1 - t, p = [[70, 6], [52, 150], [214, 86], [178, 252]]; return [0, 1].map((i) => u * u * u * p[0][i] + 3 * u * u * t * p[1][i] + 3 * u * t * t * p[2][i] + t * t * t * p[3][i]); };
  const ring = (from, to) => { g.lineCap = 'butt'; for (const [w, c] of [[40, INK], [28, PINK]]) { g.beginPath(); g.ellipse(130, 126, 58, 58, 0, from, to); g.lineWidth = w; g.strokeStyle = c; g.stroke(); } };
  rope(g, bend, 0, 0.5, 34); ring(0, Math.PI * 2); rope(g, bend, 0.46, 1, 34);
}
/** Black on transparent, as the menu bar wants it. */
export function trayIcon() {
  const c = Object.assign(document.createElement('canvas'), { width: 72, height: 72 }), g = c.getContext('2d');
  g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.ellipse(38, 34, 17, 17, 0, 0, 7); g.stroke();
  g.lineWidth = 7; g.beginPath(); g.moveTo(14, 6); g.bezierCurveTo(10, 40, 62, 26, 54, 66); g.stroke();
  return c.toDataURL('image/png');
}
