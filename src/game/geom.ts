// Small 2D geometry helpers: polylines with arc-length lookup, smooth splines,
// cubic Béziers. World units are kilometres; +x = east, +y = south.

export interface Pt {
  x: number;
  y: number;
}

/** Polyline with cumulative arc length for fast position / tangent lookup. */
export class Poly {
  pts: Pt[];
  cum: number[];
  len: number;

  constructor(pts: Pt[]) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    this.len = this.cum[this.cum.length - 1];
  }

  private seg(s: number): number {
    const c = this.cum;
    if (s <= 0) return 0;
    if (s >= this.len) return c.length - 2;
    let lo = 0;
    let hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] <= s) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Point at arc length s (clamped). */
  at(s: number, out?: Pt): Pt {
    const i = this.seg(s);
    const a = this.pts[i];
    const b = this.pts[i + 1];
    const d = this.cum[i + 1] - this.cum[i] || 1;
    const t = Math.max(0, Math.min(1, (s - this.cum[i]) / d));
    const o = out || { x: 0, y: 0 };
    o.x = a.x + (b.x - a.x) * t;
    o.y = a.y + (b.y - a.y) * t;
    return o;
  }

  /** Unit tangent at arc length s (smoothed across neighbouring samples). */
  tan(s: number): Pt {
    const h = 0.02;
    const a = this.at(Math.max(0, s - h));
    const b = this.at(Math.min(this.len, s + h));
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  }

  /** Point offset laterally (positive = left of travel). */
  off(s: number, o: number): Pt {
    const p = this.at(s);
    const t = this.tan(s);
    return { x: p.x + t.y * o, y: p.y - t.x * o };
  }

  /** Arc length of the sample closest to p. */
  nearest(p: Pt): number {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < this.pts.length - 1; i++) {
      const a = this.pts[i];
      const b = this.pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      const qx = a.x + dx * t;
      const qy = a.y + dy * t;
      const d = (p.x - qx) ** 2 + (p.y - qy) ** 2;
      if (d < bd) {
        bd = d;
        best = this.cum[i] + Math.sqrt(l2) * t;
      }
    }
    return best;
  }
}

/** Cubic Bézier sampled to n+1 points. */
export function bezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, n = 24): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    out.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
  }
  return out;
}

/**
 * Smooth curve through waypoints: a Catmull-Rom spline expressed as a chain of
 * cubic Béziers, sampled densely. Returns the samples plus the sample index of
 * every waypoint (for chainage lookup).
 */
export function spline(wp: Pt[], step = 0.03, pre?: Pt): { pts: Pt[]; idx: number[] } {
  const pts: Pt[] = [];
  const idx: number[] = [];
  const n = wp.length;
  const get = (i: number): Pt => {
    if (i < 0) return pre || { x: 2 * wp[0].x - wp[1].x, y: 2 * wp[0].y - wp[1].y };
    if (i >= n) return { x: 2 * wp[n - 1].x - wp[n - 2].x, y: 2 * wp[n - 1].y - wp[n - 2].y };
    return wp[i];
  };
  const k = 1 / 6;
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k };
    const c2 = { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k };
    const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const m = Math.max(4, Math.ceil(d / step));
    const seg = bezier(p1, c1, c2, p2, m);
    idx.push(pts.length);
    for (let j = 0; j < m; j++) pts.push(seg[j]);
    if (i === n - 2) {
      idx.push(pts.length);
      pts.push(seg[m]);
    }
  }
  return { pts, idx };
}

/** Chaikin corner cutting for closed rings (organic coastlines). */
export function chaikin(ring: Pt[], iters = 2): Pt[] {
  let r = ring;
  for (let k = 0; k < iters; k++) {
    const o: Pt[] = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      o.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      o.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    r = o;
  }
  return r;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
