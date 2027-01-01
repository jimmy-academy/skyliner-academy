// Shortest smooth flight path between two headings with a fixed turn radius (two arcs
// joined by a straight), sampled as points. Angles are screen-plane radians (x right, y down).

import { Pt } from '../game/geom';

const TAU = Math.PI * 2;
const mod = (a: number) => ((a % TAU) + TAU) % TAU;

export function dubins(p0: Pt, h0: number, p1: Pt, h1: number, R: number, step = 0.35): Pt[] {
  let best: { len: number; s0: number; s1: number; a0: number; a1: number; phi: number; L: number } | null = null;
  for (const s0 of [1, -1]) {
    for (const s1 of [1, -1]) {
      const c0 = { x: p0.x - Math.sin(h0) * R * s0, y: p0.y + Math.cos(h0) * R * s0 };
      const c1 = { x: p1.x - Math.sin(h1) * R * s1, y: p1.y + Math.cos(h1) * R * s1 };
      const dx = c1.x - c0.x;
      const dy = c1.y - c0.y;
      const d = Math.hypot(dx, dy);
      let phi = Math.atan2(dy, dx);
      let L = d;
      if (s0 !== s1) {
        if (d < 2 * R) continue;
        phi += s0 * Math.asin((2 * R) / d);
        L = Math.sqrt(d * d - 4 * R * R);
      }
      // a turn of a hair less than a full circle is rounding noise: treat it as none
      const fix = (a: number) => (a > TAU - 1e-3 ? 0 : a);
      const a0 = fix(mod(s0 * (phi - h0)));
      const a1 = fix(mod(s1 * (h1 - phi)));
      const len = (a0 + a1) * R + L;
      if (!best || len < best.len) best = { len, s0, s1, a0, a1, phi, L };
    }
  }
  const b = best!;
  const out: Pt[] = [{ x: p0.x, y: p0.y }];
  const arc = (p: Pt, h: number, s: number, a: number) => {
    const cx = p.x - Math.sin(h) * R * s;
    const cy = p.y + Math.cos(h) * R * s;
    const n = Math.max(1, Math.ceil((a * R) / step));
    for (let i = 1; i <= n; i++) {
      const g = h + (s * a * i) / n;
      out.push({ x: cx + Math.sin(g) * R * s, y: cy - Math.cos(g) * R * s });
    }
  };
  if (b.a0 > 1e-3) arc(p0, h0, b.s0, b.a0);
  const e = out[out.length - 1];
  const n = Math.max(1, Math.ceil(b.L / step));
  for (let i = 1; i <= n; i++) out.push({ x: e.x + (Math.cos(b.phi) * b.L * i) / n, y: e.y + (Math.sin(b.phi) * b.L * i) / n });
  if (b.a1 > 1e-3) arc(out[out.length - 1], b.phi, b.s1, b.a1);
  return out;
}

/** One or more full circles, flown before continuing on the same heading. */
export function circles(p: Pt, h: number, n: number, R: number, side: 1 | -1, step = 0.35): Pt[] {
  const out: Pt[] = [];
  const cx = p.x - Math.sin(h) * R * side;
  const cy = p.y + Math.cos(h) * R * side;
  const k = Math.ceil((TAU * R) / step) * n;
  for (let i = 1; i <= k; i++) {
    const g = h + (side * TAU * n * i) / k;
    out.push({ x: cx + Math.sin(g) * R * side, y: cy - Math.cos(g) * R * side });
  }
  return out;
}

export const pathLen = (pts: Pt[]) => {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
};
