// Canvas renderer for both positions. The map is drawn once into an off-screen canvas and
// re-drawn when the view settles; aircraft, weather and the drag overlay go on top each frame.

import { Pt, clamp } from '../game/geom';
import { AirSim, Plane, RW, STACKS, STACK_CAP } from './air';
import { BaseSim, RW_NAME, Zone } from './base';
import { FIELD, LANES, RW0, RW1, RWV, W as FW } from './field';
import { Craft, GroundSim } from './ground';
import { AIR_CITY, AIR_LABELS, AIR_LANDS, AIRPORT } from './mapair';

export interface Cam { cx: number; cy: number; z: number; rot: number }
export interface DragUI {
  strip: boolean;
  id: number;
  px: number;
  py: number;
  zones: Zone[];
  hot: Zone | null;
  /** finger is near the airport: the runways open out */
  near: boolean;
  /** dropping here flies the aircraft to this point */
  free: { to: Pt; path: Pt[]; wet: boolean } | null;
  path: Pt[] | null;
  wet: boolean;
}
export interface UI {
  drag: DragUI | null;
  interacting: boolean;
  time: number;
  demo: boolean;
  top: number;
  bottom: number;
  info: { id: number; until: number } | null;
}

const FONT = '"PingFang HK","PingFang TC","Noto Sans TC","Microsoft JhengHei","Heiti TC","WenQuanYi Zen Hei",system-ui,sans-serif';
const MONO = '"SF Pro Rounded",ui-rounded,"DIN Alternate","Avenir Next Condensed","Helvetica Neue",system-ui,sans-serif';

const NIGHT = {
  day: false, sea0: '#0a1d38', sea1: '#050d1b', land: '#101c2d', coast: 'rgba(120,196,240,0.6)', city: '255,196,120', cityK: 0.34, water: 'rgba(120,170,220,0.3)', place: 'rgba(190,210,235,0.34)',
  ring: 'rgba(130,180,225,0.13)', rw: '#f3f8ff', rwGlow: 'rgba(150,210,255,0.5)', grass: '#0f2030', apron: '#1b2a40', tarmac: '#070c16', edge: 'rgba(255,236,196,0.75)', taxi: 'rgba(92,214,150,0.55)',
  taxiBed: '#16243a', term: '#24364f', termEdge: 'rgba(168,214,255,0.65)', stand: 'rgba(150,185,225,0.32)', ink: '#f1f6ff', dim: 'rgba(190,208,232,0.62)', halo: 'rgba(5,11,22,0.9)', ui: '255,255,255',
  arr: '#63e6ee', dep: '#ffb45e', cargo: '#c3a6ff', quiet: '#8395b0', tag: 'rgba(6,13,26,0.78)', veil: 'rgba(3,8,18,0.3)', box: 'rgba(8,16,30,0.92)', bad: '#ff5c6e', warn: '#ffc247', good: '#5ef2a8', outline: 'rgba(3,8,16,0.85)',
};
const DAY: typeof NIGHT = {
  day: true, sea0: '#b4dcee', sea1: '#8fc3de', land: '#e4eadc', coast: 'rgba(58,110,140,0.55)', city: '140,132,120', cityK: 0.2, water: 'rgba(36,88,128,0.45)', place: 'rgba(56,76,64,0.5)',
  ring: 'rgba(40,90,130,0.16)', rw: '#22304a', rwGlow: 'rgba(40,70,110,0.25)', grass: '#cfdcb9', apron: '#d5dae2', tarmac: '#59616e', edge: 'rgba(255,255,255,0.9)', taxi: 'rgba(214,160,20,0.9)',
  taxiBed: '#b3bac6', term: '#f7f9fc', termEdge: 'rgba(70,92,124,0.8)', stand: 'rgba(70,92,124,0.4)', ink: '#14213a', dim: 'rgba(40,56,84,0.72)', halo: 'rgba(255,255,255,0.92)', ui: '18,40,70',
  arr: '#007d8f', dep: '#c65f00', cargo: '#6a45c2', quiet: '#7b879c', tag: 'rgba(255,255,255,0.9)', veil: 'rgba(236,243,248,0.3)', box: 'rgba(255,255,255,0.96)', bad: '#d41c30', warn: '#a86a00', good: '#00875a', outline: 'rgba(255,255,255,0.9)',
};
let TH = NIGHT;

/** Plan view of an airliner: nose at (0.5, 0), one unit long. */
const SHAPE = new Path2D(
  'M0.5 0 C0.48 0.035 0.42 0.05 0.34 0.052 L0.13 0.054 L-0.1 0.46 L-0.19 0.46 L-0.08 0.054 L-0.33 0.045 L-0.44 0.185 L-0.5 0.185 L-0.45 0 L-0.5 -0.185 L-0.44 -0.185 L-0.33 -0.045 L-0.08 -0.054 L-0.19 -0.46 L-0.1 -0.46 L0.13 -0.054 L0.34 -0.052 C0.42 -0.05 0.48 -0.035 0.5 0 Z',
);

const rr = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
};
const trace = (ctx: CanvasRenderingContext2D, pts: Pt[], close = false) => {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  if (close) ctx.closePath();
};

export const STRIP = { w: 74, h: 44, gap: 5, max: 4 };

export class Renderer {
  ctx: CanvasRenderingContext2D;
  W = 1;
  H = 1;
  dpr = 1;
  cam: Cam = { cx: 0, cy: 0, z: 7, rot: 0 };
  pos: 'air' | 'ground' = 'air';
  private base: HTMLCanvasElement | null = null;
  private baseCam: Cam | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  resize(W: number, H: number, dpr: number) {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.base = null;
  }

  setDay(d: boolean) {
    TH = d ? DAY : NIGHT;
    this.base = null;
  }

  setPos(p: 'air' | 'ground') {
    this.pos = p;
    this.base = null;
  }

  w2s(x: number, y: number, c = this.cam): Pt {
    const dx = x - c.cx;
    const dy = y - c.cy;
    const cs = Math.cos(c.rot);
    const sn = Math.sin(c.rot);
    return { x: this.W / 2 + (dx * cs - dy * sn) * c.z, y: this.H / 2 + (dx * sn + dy * cs) * c.z };
  }

  s2w(sx: number, sy: number): Pt {
    const c = this.cam;
    const u = (sx - this.W / 2) / c.z;
    const v = (sy - this.H / 2) / c.z;
    const cs = Math.cos(c.rot);
    const sn = Math.sin(c.rot);
    return { x: c.cx + u * cs + v * sn, y: c.cy - u * sn + v * cs };
  }

  // ---------------------------------------------------------------- base map

  private ensureBase(moving: boolean) {
    const c = this.cam;
    const b = this.baseCam;
    const same = this.base && b && b.cx === c.cx && b.cy === c.cy && b.z === c.z && b.rot === c.rot;
    if (this.base && (same || moving)) return;
    const k = Math.min(this.dpr, 2);
    const M = 1.5; // drawn larger than the screen so panning does not show its edge
    const cv = this.base || document.createElement('canvas');
    cv.width = Math.round(this.W * M * k);
    cv.height = Math.round(this.H * M * k);
    const ctx = cv.getContext('2d', { alpha: false })!;
    const g = ctx.createLinearGradient(0, 0, 0, cv.height);
    g.addColorStop(0, TH.sea1);
    g.addColorStop(0.45, TH.sea0);
    g.addColorStop(1, TH.sea1);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cv.width, cv.height);
    const cs = Math.cos(c.rot) * c.z * k;
    const sn = Math.sin(c.rot) * c.z * k;
    const world = () => ctx.setTransform(cs, sn, -sn, cs, cv.width / 2 - c.cx * cs + c.cy * sn, cv.height / 2 - c.cx * sn - c.cy * cs);
    world();
    ctx.lineJoin = ctx.lineCap = 'round';
    if (this.pos === 'air') this.baseAir(ctx, 1 / c.z);
    else this.baseGround(ctx, 1 / c.z);
    // labels upright
    ctx.setTransform(k, 0, 0, k, cv.width / 2 - (this.W / 2) * k, cv.height / 2 - (this.H / 2) * k);
    this.labels(ctx);
    this.base = cv;
    this.baseCam = { ...c };
  }

  private baseAir(ctx: CanvasRenderingContext2D, px: number) {
    const land = new Path2D();
    for (const l of [...AIR_LANDS, AIRPORT]) {
      land.moveTo(l[0].x, l[0].y);
      for (const p of l) land.lineTo(p.x, p.y);
      land.closePath();
    }
    for (const [w, a] of [[5, 0.05], [2.6, 0.07], [1.1, 0.1]]) {
      ctx.lineWidth = w;
      ctx.strokeStyle = TH.day ? `rgba(255,255,255,${a * 1.6})` : `rgba(70,150,210,${a})`;
      ctx.stroke(land);
    }
    ctx.fillStyle = TH.land;
    ctx.fill(land);
    ctx.save();
    ctx.clip(land);
    for (const q of AIR_CITY) {
      const g = ctx.createRadialGradient(q.p.x, q.p.y, 0, q.p.x, q.p.y, q.r);
      g.addColorStop(0, `rgba(${TH.city},${TH.cityK * q.k})`);
      g.addColorStop(1, `rgba(${TH.city},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(q.p.x - q.r, q.p.y - q.r, q.r * 2, q.r * 2);
      // points of light
      ctx.fillStyle = `rgba(${TH.city},${TH.day ? 0.28 : 0.7 * q.k})`;
      const n = Math.round(q.r * 16);
      for (let i = 0; i < n; i++) {
        const j = Math.abs(Math.sin(i * 12.9898 + q.p.x) * 43758.5453) % 1;
        const a = i * 2.399 + j * 1.7;
        const r = q.r * 0.92 * Math.sqrt((i + 0.5) / n) * (0.72 + 0.28 * ((j * 7.3) % 1));
        const d = Math.max(px * 1.1, 0.07);
        ctx.fillRect(q.p.x + Math.cos(a) * r, q.p.y + Math.sin(a) * r, d, d);
      }
    }
    ctx.restore();
    ctx.lineWidth = 1.3 * px;
    ctx.strokeStyle = TH.coast;
    ctx.stroke(land);
    // range rings
    ctx.strokeStyle = TH.ring;
    ctx.lineWidth = px;
    for (const r of [15, 30, 45, 60]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const [a, b] of RW) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = Math.max(7 * px, 0.3);
      ctx.strokeStyle = TH.rwGlow;
      ctx.globalAlpha = 0.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(2.6 * px, 0.07);
      ctx.strokeStyle = TH.rw;
      ctx.stroke();
    }
  }

  private baseGround(ctx: CanvasRenderingContext2D, px: number) {
    const isle = (o: number) => {
      ctx.beginPath();
      const pts: [number, number][] = [
        [-4.55, 2.65], [4.0, 2.75], [4.45, 2.1], [4.6, 0.4], [5.1, -0.6], [4.6, -1.4], [4.35, -2.9], [3.4, -3.35], [-3.9, -2.9], [-4.6, -2.0], [-4.7, 1.9],
      ];
      const P = pts.map(([u, v]) => FW(u * (1 + o / 4.6), v * (1 + o / 2.8)));
      const m = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const s = m(P[P.length - 1], P[0]);
      ctx.moveTo(s.x, s.y);
      for (let i = 0; i < P.length; i++) {
        const e = m(P[i], P[(i + 1) % P.length]);
        ctx.quadraticCurveTo(P[i].x, P[i].y, e.x, e.y);
      }
      ctx.closePath();
    };
    for (const [o, a] of [[0.34, 0.06], [0.2, 0.08], [0.09, 0.12]]) {
      isle(o);
      ctx.fillStyle = TH.day ? `rgba(255,255,255,${a * 1.8})` : `rgba(80,160,220,${a})`;
      ctx.fill();
    }
    isle(0);
    ctx.fillStyle = TH.grass;
    ctx.fill();
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = TH.coast;
    ctx.stroke();
    const box = (u0: number, v0: number, u1: number, v1: number, r: number, fill: string, line?: string) => {
      const a = FW(Math.min(u0, u1), Math.max(v0, v1));
      rr(ctx, a.x, a.y, Math.abs(u1 - u0), Math.abs(v1 - v0), r);
      ctx.fillStyle = fill;
      ctx.fill();
      if (line) {
        ctx.lineWidth = Math.max(1.2 * px, 0.012);
        ctx.strokeStyle = line;
        ctx.stroke();
      }
    };
    // aprons
    box(-3.35, LANES.LC2 + 0.05, 3.35, LANES.LS2 - 0.05, 0.14, TH.apron);
    box(0.35, LANES.LG + 0.05, 3.15, -3.1, 0.12, TH.apron);
    // taxi lanes
    for (const [w, c] of [[0.17, TH.taxiBed], [Math.max(1.1 * px, 0.014), TH.taxi]] as [number, string][]) {
      ctx.lineWidth = w;
      ctx.strokeStyle = c;
      for (const e of FIELD.edges) {
        if (w < 0.1 && e.kind === 'spur') ctx.globalAlpha = 0.45;
        ctx.beginPath();
        trace(ctx, e.poly.pts);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      for (const e of FIELD.entries) {
        ctx.beginPath();
        trace(ctx, e.poly.pts.slice(0, 16));
        ctx.stroke();
      }
    }
    // runways
    for (const v of RWV) {
      const a = FW(RW0 - 0.2, v);
      const b = FW(RW1 + 0.15, v);
      ctx.lineCap = 'butt';
      ctx.lineWidth = 0.27;
      ctx.strokeStyle = TH.edge;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(a.x - 0.01, a.y);
      ctx.lineTo(b.x + 0.01, b.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 0.24;
      ctx.strokeStyle = TH.tarmac;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.lineWidth = Math.max(px, 0.016);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.setLineDash([0.14, 0.12]);
      ctx.beginPath();
      ctx.moveTo(a.x + 0.35, a.y);
      ctx.lineTo(b.x - 0.35, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // piano keys
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      for (let i = -3; i <= 3; i++) {
        if (!i) continue;
        ctx.fillRect(a.x + 0.06, a.y + i * 0.03 - 0.009, 0.16, 0.018);
        ctx.fillRect(b.x - 0.22, b.y + i * 0.03 - 0.009, 0.16, 0.018);
      }
      // approach lights
      ctx.fillStyle = TH.day ? 'rgba(90,100,120,0.6)' : 'rgba(255,240,205,0.85)';
      for (let i = 1; i <= 9; i++) {
        const d = Math.max(1.7 * px, 0.022);
        ctx.fillRect(a.x - i * 0.11 - d / 2, a.y - d / 2, d, d);
      }
      ctx.lineCap = 'round';
    }
    // stands
    ctx.lineWidth = Math.max(px, 0.01);
    ctx.strokeStyle = TH.stand;
    for (const s of FIELD.stands) {
      const sg = Math.sign(Math.sin(s.h));
      ctx.beginPath();
      ctx.moveTo(s.x - 0.17, s.y - sg * 0.36);
      ctx.lineTo(s.x - 0.17, s.y + sg * 0.03);
      ctx.lineTo(s.x + 0.17, s.y + sg * 0.03);
      ctx.lineTo(s.x + 0.17, s.y - sg * 0.36);
      ctx.stroke();
    }
    // buildings (the real ones in spirit: Terminal 1 with its hall to the east, the X of the midfield, cargo sheds)
    const wall = TH.termEdge;
    box(0.45, -0.2, 2.95, -0.53, 0.1, TH.term, wall);
    box(2.75, 0.1, 3.3, -0.83, 0.12, TH.term, wall);
    box(-2.3, -0.2, -1.15, -0.53, 0.1, TH.term, wall);
    box(0.45, -2.82, 2.95, -3.02, 0.05, TH.term, wall);
    box(-3.2, -0.3, -2.5, -0.43, 0.04, TH.term, wall);
  }

  private labels(ctx: CanvasRenderingContext2D) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const put = (p: Pt, text: string, size: number, col: string, sp = 1.4) => {
      const s = this.w2s(p.x, p.y);
      const fs = clamp(size * (0.9 + (this.pos === 'air' ? (this.cam.z - 7) / 30 : (this.cam.z - 65) / 260)), size * 0.9, size * 2);
      ctx.font = `600 ${fs}px ${FONT}`;
      ctx.fillStyle = col;
      const ch = [...text];
      ch.forEach((c, i) => ctx.fillText(c, s.x + (i - (ch.length - 1) / 2) * fs * sp, s.y));
    };
    if (this.pos === 'air') for (const l of AIR_LABELS) put(l.p, l.text, l.size, l.water ? TH.water : TH.place);
    else {
      const tilt = (p: Pt, text: string, size: number, col: string, bed?: string) => {
        const s = this.w2s(p.x, p.y);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(this.cam.rot);
        ctx.font = `700 ${(size * this.cam.z) / 65}px ${FONT}`;
        if (bed) {
          const w = ctx.measureText(text).width + 8;
          ctx.fillStyle = bed;
          ctx.fillRect(-w / 2, -size * 0.06 * (this.cam.z / 10), w, size * 0.12 * (this.cam.z / 10));
        }
        ctx.fillStyle = col;
        ctx.fillText(text, 0, 0);
        ctx.restore();
      };
      tilt(FW(1.6, -0.365), '一 號 客 運 大 樓', 10.5, TH.dim);
      tilt(FW(-1.73, -0.365), '中場客運廊', 9.5, TH.dim);
      tilt(FW(1.7, -2.92), '貨 運 站', 9, TH.dim);
      tilt(FW(-2.85, -0.365), '外圍', 6.5, TH.dim);
      const rn = ['07L', '07C', '07R'];
      RWV.forEach((v, i) => tilt(FW(-2.95, v), `${rn[i]}　${RW_NAME[i]}`, 9.5, TH.day ? 'rgba(255,255,255,0.92)' : 'rgba(226,238,255,0.8)', TH.tarmac));
    }
  }

  // ---------------------------------------------------------------- frame

  draw(sim: BaseSim, ui: UI) {
    this.ensureBase(ui.interacting);
    const ctx = this.ctx;
    const k = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const b = this.base!;
    const bc = this.baseCam!;
    ctx.fillStyle = TH.sea1;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    // the cached map, moved and scaled to the current view
    const s = this.cam.z / bc.z;
    const o = this.w2s(bc.cx, bc.cy);
    const w = this.W * 1.5 * s;
    const h = this.H * 1.5 * s;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.drawImage(b, o.x - w / 2, o.y - h / 2, w, h);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.textBaseline = 'middle';
    if (sim instanceof AirSim) this.air(sim, ui);
    else if (sim instanceof GroundSim) this.ground(sim, ui);
    // floating figures
    ctx.textAlign = 'center';
    for (const f of sim.fx) {
      const p = this.w2s(f.x, f.y);
      const q = f.t / 1.4;
      ctx.globalAlpha = clamp(1.6 - q * 1.6, 0, 1);
      ctx.font = `800 12.5px ${MONO}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = TH.halo;
      ctx.strokeText(f.text, p.x, p.y - 20 - q * 22);
      ctx.fillStyle = TH.day ? TH.ink : f.color;
      ctx.fillText(f.text, p.x, p.y - 20 - q * 22);
    }
    ctx.globalAlpha = 1;
    if (ui.drag) this.drag(sim, ui.drag, ui);
    else if (ui.info) this.info(sim, ui.info.id, ui);
  }

  private plane(x: number, y: number, ang: number, len: number, fill: string, o: { glow?: string; alpha?: number; shadow?: number } = {}) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = o.alpha ?? 1;
    if (o.shadow) {
      ctx.save();
      ctx.translate(x + o.shadow * 0.6, y + o.shadow);
      ctx.rotate(ang);
      ctx.scale(len, len);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fill(SHAPE);
      ctx.restore();
    }
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.scale(len, len);
    ctx.lineWidth = 2.6 / len;
    ctx.strokeStyle = o.glow || TH.outline;
    ctx.stroke(SHAPE);
    ctx.fillStyle = fill;
    ctx.fill(SHAPE);
    ctx.restore();
  }

  private tag(x: number, y: number, text: string, col: string, bg = TH.tag) {
    const ctx = this.ctx;
    ctx.font = `700 9px ${MONO}`;
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 8;
    rr(ctx, x - w / 2, y - 6.5, w, 13, 6.5);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = col;
    ctx.fillText(text, x, y + 0.5);
  }

  private bang(x: number, y: number, t: number, glyph: string, col: string) {
    const ctx = this.ctx;
    const r = 11.5 + 1.8 * Math.sin(t * 7);
    ctx.beginPath();
    ctx.arc(x, y, r + 7, 0, Math.PI * 2);
    ctx.fillStyle = `${col}33`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.font = `800 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText(glyph, x, y + 1);
  }

  private line(pts: Pt[], from = 0) {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = from; i < pts.length; i++) {
      const p = this.w2s(pts[i].x, pts[i].y);
      if (i === from) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
  }

  // ---------------------------------------------------------------- air

  private air(sim: AirSim, ui: UI) {
    const ctx = this.ctx;
    const z = this.cam.z;
    const t = ui.time;
    // thunderstorms, radar style
    for (const s of sim.storms) {
      const c = this.w2s(s.x, s.y);
      const cols = TH.day ? ['40,150,90', '220,160,0', '214,50,40'] : ['60,200,130', '255,200,60', '255,80,80'];
      [1, 0.68, 0.36].forEach((k, i) => {
        ctx.beginPath();
        for (let a = 0; a <= 40; a++) {
          const g = (a / 40) * Math.PI * 2;
          const r = s.r * k * z * (1 + 0.13 * Math.sin(3 * g + s.seed + t * 0.12) + 0.08 * Math.sin(7 * g + s.seed * 2 - t * 0.2));
          const x = c.x + Math.cos(g) * r;
          const y = c.y + Math.sin(g) * r;
          if (a) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(${cols[i]},${0.17 + i * 0.07})`;
        ctx.fill();
      });
      if (Math.sin(t * 2.3 + s.seed) > 0.97) {
        // a flash inside the cloud
        const fx = c.x + Math.sin(s.seed * 7 + Math.floor(t)) * s.r * z * 0.3;
        const g = ctx.createRadialGradient(fx, c.y, 0, fx, c.y, s.r * z * 0.6);
        g.addColorStop(0, 'rgba(255,255,255,0.35)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(fx - s.r * z, c.y - s.r * z, s.r * z * 2, s.r * z * 2);
      }
      ctx.font = `700 10px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = TH.ink;
      ctx.fillText('雷暴', c.x, c.y);
    }
    // final approach tracks for the direction in use
    for (let i = 0; i < 3; i++) {
      const r = sim.role(i);
      const th = sim.thr(i);
      const a = this.w2s(th.p.x, th.p.y);
      if (r === 'X') {
        const e = this.w2s(th.end.x, th.end.y);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(e.x, e.y);
        ctx.lineWidth = 4;
        ctx.strokeStyle = sim.rw[i] === 'X' ? (TH.day ? '#9aa7b6' : '#2c3b52') : TH.bad;
        ctx.stroke();
        continue;
      }
      if (r === 'D') continue;
      const q = this.w2s(th.p.x - Math.cos(th.h) * 20, th.p.y - Math.sin(th.h) * 20);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(q.x, q.y);
      ctx.setLineDash([2, 6]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = TH.arr;
      ctx.globalAlpha = 0.4;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    // holding stacks
    for (const s of STACKS) {
      const n = sim.planes.filter((p) => p.stack === s.id).length;
      const c = this.w2s(s.p.x, s.p.y);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 6);
      ctx.lineTo(c.x + 5.4, c.y + 3.6);
      ctx.lineTo(c.x - 5.4, c.y + 3.6);
      ctx.closePath();
      ctx.lineWidth = 1.5;
      const full = n >= STACK_CAP;
      ctx.strokeStyle = full ? TH.warn : TH.dim;
      ctx.stroke();
      ctx.font = `700 9.5px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = full ? TH.warn : TH.dim;
      // below the racetrack, clear of the aircraft flying it
      ctx.fillText(`${s.name}  ${n}/${STACK_CAP}`, clamp(c.x, 38, this.W - 38), c.y + 34);
    }
    // cleared paths
    for (const p of sim.planes) {
      if (p.st !== 'final' && p.st !== 'vector') continue;
      const i = p.path.cum.findIndex((c) => c > p.s);
      if (i < 0) continue;
      this.line([{ x: p.x, y: p.y }, ...p.path.pts.slice(i)]);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = p.sos ? TH.bad : TH.arr;
      ctx.globalAlpha = p.st === 'final' ? 0.38 : 0.5;
      if (p.st === 'vector') ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    for (const p of sim.planes) this.airPlane(sim, p, ui);
    if (!ui.demo) this.strips(sim, ui);
    if (!ui.demo) this.hint(sim, ui);
  }

  private airPlane(sim: AirSim, p: Plane, ui: UI) {
    const ctx = this.ctx;
    const c = this.w2s(p.x, p.y);
    if (c.x < -40 || c.x > this.W + 40 || c.y < -40 || c.y > this.H + 40) return;
    const len = (p.f.cat === 'S' ? 24 : p.f.cat === 'H' ? 20 : 16) * clamp(0.8 + this.cam.z / 35, 0.9, 1.7);
    const late = p.arr && p.age > 105 && p.st !== 'final' && p.st !== 'roll';
    const col = p.sos ? TH.bad : p.f.cargo ? TH.cargo : p.arr ? TH.arr : TH.dep;
    p.trail.forEach((q, i) => {
      const s = this.w2s(q.x, q.y);
      ctx.globalAlpha = (i + 1) / 16;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    const wait = p.arr && (p.st === 'hold' || p.st === 'orbit' || p.st === 'star' || p.st === 'missed' || p.st === 'vector');
    if (p.avoid > 0) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, len * 0.8 + 3 * Math.sin(ui.time * 9), 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = TH.bad;
      ctx.stroke();
    }
    this.plane(c.x, c.y, p.h + this.cam.rot, len, col, { alpha: p.st === 'roll' ? clamp((p.path.len - p.s) / 1, 0.15, 1) : 1, shadow: clamp(p.alt, 0, 5) });
    if (p.st === 'roll') return;
    if (wait) {
      // fuel left, as an arc round the aircraft
      const f = clamp(p.fuel / 280, 0, 1);
      ctx.beginPath();
      ctx.arc(c.x, c.y, len * 0.72, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = f < 0.2 ? TH.bad : f < 0.45 ? TH.warn : `rgba(${TH.ui},0.35)`;
      ctx.stroke();
    }
    const txt = `${p.f.code}${p.f.cat === 'M' ? '' : ` ${p.f.cat}`}`;
    const side = p.st === 'hold' ? (Math.round(p.talt) % 2 ? 1 : -1) : 1;
    this.tag(c.x + side * 4, c.y + side * (len * 0.5 + 11), txt, late ? TH.warn : col);
    if (p.sos === 1) this.bang(c.x, c.y - len * 0.5 - 15, ui.time, '!', '#ff3d54');
    void sim;
  }

  stripRect(i: number, ui: UI) {
    const x0 = 10;
    return { x: x0 + i * (STRIP.w + STRIP.gap), y: this.H - ui.bottom - 58 - STRIP.h, w: STRIP.w, h: STRIP.h };
  }

  private strips(sim: AirSim, ui: UI) {
    const ctx = this.ctx;
    sim.strips.slice(0, STRIP.max).forEach((q, i) => {
      const r = this.stripRect(i, ui);
      const held = ui.drag?.strip && ui.drag.id === q.id;
      ctx.globalAlpha = held ? 0.35 : 1;
      rr(ctx, r.x, r.y, r.w, r.h, 10);
      ctx.fillStyle = TH.day ? 'rgba(18,28,46,0.88)' : 'rgba(14,24,42,0.86)';
      ctx.fill();
      const bad = q.wait > 50;
      const late = q.wait > 30;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = bad ? '#ff5c6e' : late ? '#ffc247' : 'rgba(255,255,255,0.2)';
      ctx.stroke();
      rr(ctx, r.x + 5, r.y + 8, 3, r.h - 16, 1.5);
      ctx.fillStyle = q.f.cargo ? '#c3a6ff' : '#ffb45e';
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.font = `800 12px ${MONO}`;
      ctx.fillStyle = '#f1f6ff';
      ctx.fillText(q.f.code, r.x + 13, r.y + 15);
      if (q.f.cat !== 'M') {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffd08a';
        ctx.fillText(q.f.cat, r.x + r.w - 7, r.y + 15);
        ctx.textAlign = 'left';
      }
      ctx.font = `500 10.5px ${FONT}`;
      ctx.fillStyle = bad ? '#ff9aa6' : 'rgba(214,226,245,0.75)';
      ctx.fillText(q.f.city, r.x + 13, r.y + 31);
      ctx.globalAlpha = 1;
    });
    const more = sim.strips.length - STRIP.max;
    if (more > 0) {
      const r = this.stripRect(STRIP.max - 1, ui);
      this.tag(r.x + r.w - 8, r.y - 2, `+${more}`, '#06101e', '#ffc247');
    }
  }

  // ---------------------------------------------------------------- ground

  private ground(sim: GroundSim, ui: UI) {
    const ctx = this.ctx;
    const t = ui.time;
    const z = this.cam.z;
    for (let i = 0; i < 3; i++) {
      const off = sim.rw[i] === 'X';
      if (!off && sim.role(i) !== 'X') continue;
      const a = this.w2s(...(Object.values(FW(RW0, RWV[i])) as [number, number]));
      const b = this.w2s(...(Object.values(FW(RW1, RWV[i])) as [number, number]));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = z * 0.2;
      ctx.strokeStyle = off ? (TH.day ? 'rgba(120,130,146,0.75)' : 'rgba(14,22,36,0.8)') : `rgba(255,70,90,${0.35 + 0.15 * Math.sin(t * 5)})`;
      ctx.lineCap = 'butt';
      ctx.stroke();
      ctx.lineCap = 'round';
      if (off) {
        for (const k of [0.12, 0.5, 0.88]) {
          const x = a.x + (b.x - a.x) * k;
          const y = a.y + (b.y - a.y) * k;
          ctx.beginPath();
          ctx.moveTo(x - 6, y - 6);
          ctx.lineTo(x + 6, y + 6);
          ctx.moveTo(x + 6, y - 6);
          ctx.lineTo(x - 6, y + 6);
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#ffc247';
          ctx.stroke();
        }
      }
    }
    // groups shut on this shift
    for (const g of FIELD.groups) {
      if (sim.groups().includes(g)) continue;
      for (const s of g.stands) {
        const p = this.w2s(s.x, s.y);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = TH.bad;
        ctx.globalAlpha = 0.55;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    const rank = (c: Craft) => (c.st === 'stand' ? 0 : c.alt > 0 ? 2 : 1);
    for (const c of sim.craft.slice().sort((a, b) => rank(a) - rank(b))) this.groundCraft(sim, c, ui);
    for (const c of sim.craft) {
      const p = this.w2s(c.x, c.y);
      if (c.stuck === 1) this.bang(p.x, p.y, t, '拖', '#ff8a2b');
      else if (c.stuck === 2) this.ringAt(p, 15, 1 - c.stuckT / 7, TH.warn);
      if (c.sos === 1) this.bang(p.x, p.y - 20, t, '+', '#ff3d54');
    }
    for (const q of sim.closed) {
      const p = this.w2s(...(Object.values(FW(0, RWV[q.rw])) as [number, number]));
      if (!q.tapped) this.bang(p.x, p.y, t, '!', '#ff3d54');
      else this.ringAt(p, 14, 1 - (q.until - sim.t) / 9, TH.warn);
    }
    if (sim.apronShut) {
      ctx.fillStyle = `rgba(255,60,80,${0.05 + 0.03 * Math.sin(t * 3)})`;
      ctx.fillRect(0, 0, this.W, this.H);
      if (Math.sin(t * 1.9) > 0.985) {
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(0, 0, this.W, this.H);
      }
      if (!ui.demo) this.tag(this.W / 2, this.H - ui.bottom - 66, `紅色閃電　停機坪停工　${Math.ceil(sim.stormUntil - sim.t)} 秒`, '#fff', 'rgba(214,28,48,0.9)');
    }
    if (!ui.demo) this.hint(sim, ui);
  }

  private ringAt(p: Pt, r: number, k: number, col: string, w = 2.4) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.lineWidth = w;
    ctx.strokeStyle = `rgba(${TH.ui},0.16)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(k, 0, 1));
    ctx.strokeStyle = col;
    ctx.stroke();
  }

  private groundCraft(sim: GroundSim, c: Craft, ui: UI) {
    const ctx = this.ctx;
    const p = this.w2s(c.x, c.y);
    if (p.x < -60 || p.x > this.W + 60 || p.y < -60 || p.y > this.H + 60) return;
    const z = this.cam.z;
    const t = ui.time;
    const len = c.len * z * (1 + c.alt * 0.5);
    const busy = c.st === 'stand' && !c.ready;
    const ready = c.st === 'stand' && c.ready && c.order < 0;
    const lost = c.arr && !c.stand && c.st !== 'around';
    const col = c.sos ? TH.bad : busy ? TH.quiet : c.f.cargo ? TH.cargo : c.arr ? TH.arr : TH.dep;
    if ((ready && !sim.apronShut && !sim.level.autoDep) || (lost && (c.st === 'taxi' || c.st === 'land'))) {
      const late = c.age > (c.arr ? 20 : 28);
      ctx.beginPath();
      ctx.arc(p.x, p.y, len * 0.62 + 2.5 + 2.5 * Math.sin(t * 5 + c.id), 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = late ? TH.bad : col;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    this.plane(p.x, p.y, c.h + this.cam.rot, len, col, { shadow: c.alt * 14 });
    if (busy) this.ringAt(p, len * 0.34, c.turn / c.need, TH.day ? '#00875a' : '#7ff1d0', 2);
    else if (c.st !== 'stand' || ready || c.order >= 0) {
      if (c.alt > 0.95) return;
      const txt = `${c.f.code}${c.f.cat === 'S' ? ' S' : ''}`;
      if (c.st === 'stand') {
        // behind the tail: stands are too close together for a label underneath
        const a = c.h + this.cam.rot;
        const d = len * 0.5 + (Math.abs(Math.cos(a)) > 0.5 ? 21 : 9);
        this.tag(p.x - Math.cos(a) * d, p.y - Math.sin(a) * d, txt, col);
      } else this.tag(p.x, p.y + len * 0.5 + 9, txt, c.sos ? TH.bad : col);
    }
  }

  // ---------------------------------------------------------------- overlay while dragging

  /** Where a drop target is on the screen. Runways in the air view are fanned out over the airport. */
  zonePos(zn: Zone, zones: Zone[]): Pt {
    if (this.pos === 'ground' || zn.runway === undefined) {
      const p = this.w2s(zn.x, zn.y);
      return { x: clamp(p.x, 52, this.W - 52), y: p.y };
    }
    const list = zones.filter((q) => q.runway !== undefined);
    const i = list.indexOf(zn);
    const c = this.w2s(0, 0);
    return { x: clamp(c.x, 70, this.W - 70), y: c.y + (i - (list.length - 1) / 2) * 48 };
  }

  private drag(sim: BaseSim, d: DragUI, ui: UI) {
    const ctx = this.ctx;
    const t = ui.time;
    ctx.fillStyle = TH.veil;
    ctx.fillRect(0, 0, this.W, this.H);
    const src = this.source(sim, d, ui);
    const path = d.hot ? d.path : d.free?.path;
    const wet = d.hot ? d.wet : d.free?.wet;
    if (path && path.length > 1) {
      this.line(path);
      ctx.lineWidth = 7;
      ctx.strokeStyle = wet ? 'rgba(255,92,110,0.25)' : `rgba(${TH.ui},0.16)`;
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -t * 40;
      ctx.strokeStyle = wet ? TH.bad : TH.ink;
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (src) {
      const q = d.hot ? this.zonePos(d.hot, d.zones) : { x: d.px, y: d.py };
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.lineTo(q.x, q.y);
      ctx.lineWidth = 2.2;
      ctx.setLineDash([2, 7]);
      ctx.lineDashOffset = -t * 30;
      ctx.strokeStyle = TH.ink;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (src) {
      ctx.beginPath();
      ctx.arc(src.x, src.y, 17 + 1.5 * Math.sin(t * 6), 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = `rgba(${TH.ui},0.8)`;
      ctx.stroke();
    }
    const tone = (z: Zone) => (z.tone === 'dep' ? TH.dep : z.tone === 'hold' ? TH.ink : z.tone === 'warn' ? TH.bad : TH.arr);
    const fan = this.pos === 'air';
    if (fan && !d.near && d.zones.some((q) => q.runway !== undefined)) {
      const c = this.w2s(0, 0);
      const r = 30 + 3 * Math.sin(t * 5);
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = d.strip ? TH.dep : TH.arr;
      ctx.stroke();
      this.tag(c.x, c.y - r - 11, d.strip ? '拖到機場起飛' : '拖到機場落地', TH.ink, TH.box);
    }
    // the one under the finger goes on top
    for (const q of d.zones.slice().sort((a, b) => Number(a === d.hot) - Number(b === d.hot))) {
      const pill = this.pos === 'ground' || q.runway !== undefined;
      if (fan && q.runway !== undefined && !d.near) continue;
      const hot = q === d.hot;
      const p = this.zonePos(q, d.zones);
      const col = tone(q);
      if (!pill) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, hot ? 24 : 14, 0, Math.PI * 2);
        ctx.fillStyle = hot ? `rgba(${TH.ui},0.2)` : `rgba(${TH.ui},0.06)`;
        ctx.fill();
        ctx.lineWidth = hot ? 2.6 : 1.5;
        ctx.setLineDash(hot ? [] : [4, 4]);
        ctx.strokeStyle = col;
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }
      ctx.font = `700 ${hot ? 14.5 : 12.5}px ${FONT}`;
      const w = ctx.measureText(q.label).width + (hot ? 30 : 22);
      const h = hot ? 42 : 34;
      rr(ctx, p.x - w / 2, p.y - h / 2, w, h, h / 2);
      ctx.fillStyle = hot ? col : TH.box;
      ctx.fill();
      ctx.lineWidth = hot ? 2.4 : 1.7;
      ctx.strokeStyle = hot ? '#fff' : col;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = hot ? (TH.day ? '#fff' : '#06101e') : TH.ink;
      ctx.fillText(q.label, p.x, p.y + 1);
    }
    if (!d.hot && d.free) {
      const q = this.w2s(d.free.to.x, d.free.to.y);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 11, 0, Math.PI * 2);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(q.x + a * 15, q.y + b * 15);
        ctx.lineTo(q.x + a * 6, q.y + b * 6);
      }
      ctx.lineWidth = 2;
      ctx.strokeStyle = d.free.wet ? TH.bad : TH.ink;
      ctx.stroke();
    }
    // what a drop here will do, where the finger never covers it
    const msg = d.hot ? (this.pos === 'ground' ? d.hot.note! : `${d.hot.label}${d.hot.note ? `　${d.hot.note}` : ''}`) : d.free ? '飛往此處，再盤旋等候' : this.pos === 'air' ? (d.strip ? '拖到跑道上放手' : '拖到跑道、等候點或空白位置') : '拖到亮起嘅標籤上放手';
    const txt = wet ? `${msg}　⚠ 穿越雷暴` : msg;
    ctx.font = `700 ${d.hot ? 14.5 : 13}px ${FONT}`;
    const mw = Math.min(this.W - 20, ctx.measureText(txt).width + 30);
    rr(ctx, this.W / 2 - mw / 2, ui.top, mw, 34, 17);
    ctx.fillStyle = d.hot ? tone(d.hot) : 'rgba(8,16,30,0.88)';
    if (wet) ctx.fillStyle = TH.bad;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = d.hot && !wet ? (TH.day ? (d.hot.tone === 'hold' ? '#fff' : '#fff') : '#06101e') : '#fff';
    ctx.fillText(txt, this.W / 2, ui.top + 17.5, mw - 22);
  }

  private source(sim: BaseSim, d: DragUI, ui: UI): Pt | null {
    if (sim instanceof AirSim) {
      if (d.strip) {
        const i = sim.strips.findIndex((q) => q.id === d.id);
        if (i < 0 || i >= STRIP.max) return null;
        const r = this.stripRect(i, ui);
        return { x: r.x + r.w / 2, y: r.y };
      }
      const p = sim.planes.find((q) => q.id === d.id);
      return p ? this.w2s(p.x, p.y) : null;
    }
    const c = (sim as GroundSim).craft.find((q) => q.id === d.id);
    return c ? this.w2s(c.x, c.y) : null;
  }

  // ---------------------------------------------------------------- details and hints

  private info(sim: BaseSim, id: number, ui: UI) {
    const ctx = this.ctx;
    let p: Pt;
    const L: string[] = [];
    let bad = false;
    const catName = { M: '中型', H: '重型 H', S: '超級 S' };
    const load = (f: { cargo: boolean; pax: number; type: string; cat: 'M' | 'H' | 'S' }) => `${f.type}　${catName[f.cat]}　${f.cargo ? '貨機' : `乘客 ${f.pax}`}`;
    if (sim instanceof AirSim) {
      const q = sim.planes.find((o) => o.id === id);
      if (!q) return;
      p = this.w2s(q.x, q.y);
      L.push(`${q.f.code}　${q.arr ? `${q.f.city}來` : `往${q.f.city}`}`, load(q.f));
      if (!q.arr) L.push(q.st === 'line' ? '跑道上等候空檔' : '離場爬升中');
      else if (q.sos) L.push(q.sosText + (q.sos === 1 ? ' — 點擊派救護' : ' — 救護已待命'));
      else if (q.st === 'final') L.push(`${Math.max(0, Math.round(q.slot - sim.t))} 秒後落${sim.rwName(q.runway)}`);
      else L.push(`剩餘燃油 ${Math.max(0, Math.round(q.fuel))} 秒${q.age > 105 ? '　乘客好悶' : q.st === 'hold' ? '　盤旋中' : ''}`);
      bad = !!q.sos || q.age > 105;
    } else {
      const q = (sim as GroundSim).craft.find((o) => o.id === id);
      if (!q) return;
      p = this.w2s(q.x, q.y);
      L.push(`${q.f.code}　${q.arr ? `${q.f.city}來` : `往${q.f.city}`}`, load(q.f));
      const g = q.stand ? FIELD.groups.find((o) => o.id === q.stand!.group)!.name : '';
      L.push(
        q.stuck ? '故障，等候拖車' : q.st === 'stand' ? (q.ready ? (q.order >= 0 ? '等候推出' : `準備好，等咗 ${Math.round(q.age)} 秒`) : `${g}　上落客 ${Math.round((q.turn / q.need) * 100)}%`)
          : q.arr ? (q.stand ? `前往${g}` : '未有停機位') : q.queued ? '等候起飛' : q.st === 'line' ? '起飛' : `滑行往${RW_NAME[q.rw]}`,
      );
      bad = !!q.stuck || (q.ready && q.age > 28 && q.st === 'stand') || (q.arr && !q.stand);
    }
    if (p.x < -20 || p.x > this.W + 20 || p.y < 50 || p.y > this.H + 20) return;
    let w = 0;
    const fnt = (i: number) => `${i ? 500 : 700} ${i ? 11.5 : 12.5}px ${FONT}`;
    L.forEach((s, i) => {
      ctx.font = fnt(i);
      w = Math.max(w, ctx.measureText(s).width);
    });
    w += 22;
    const h = 12 + L.length * 16;
    const x = clamp(p.x - w / 2, 8, this.W - w - 8);
    let y = p.y - h - 24;
    if (y < ui.top + 30) y = p.y + 26;
    rr(ctx, x, y, w, h, 10);
    ctx.fillStyle = TH.box;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = bad ? TH.bad : `rgba(${TH.ui},0.3)`;
    ctx.stroke();
    ctx.textAlign = 'left';
    L.forEach((s, i) => {
      ctx.font = fnt(i);
      ctx.fillStyle = i === 0 ? TH.ink : i === 2 && bad ? TH.warn : TH.dim;
      ctx.fillText(s, x + 11, y + 14 + i * 16);
    });
  }

  /** A ghost finger showing the first drags of a shift. */
  private hint(sim: BaseSim, ui: UI) {
    const h = sim.level.hint?.(sim);
    if (!h || ui.drag) return;
    const ctx = this.ctx;
    let a: Pt;
    if (h.from === 'strip') {
      const r = this.stripRect(0, ui);
      a = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    } else a = this.w2s(h.from.x, h.from.y);
    const b = this.w2s(h.to.x, h.to.y);
    const k = (ui.time % 2.2) / 2.2;
    const e = clamp((k - 0.12) / 0.62, 0, 1);
    const q = e * e * (3 - 2 * e);
    const x = a.x + (b.x - a.x) * q;
    const y = a.y + (b.y - a.y) * q;
    ctx.globalAlpha = k > 0.86 ? (1 - k) / 0.14 : Math.min(1, k / 0.1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(x, y);
    ctx.setLineDash([2, 8]);
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = TH.ink;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${TH.ui},0.28)`;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
