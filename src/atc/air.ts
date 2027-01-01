// Air position: approach control. Arrivals come in to four holding stacks; the player drags
// each one onto a runway (landing slot), another stack, or any point on the map. Departures
// wait as strips and are dragged onto a runway. Landing slots keep the required wake spacing
// by themselves: an aircraft cleared too early flies a longer path. Nothing can collide.

import { Poly, Pt, clamp } from '../game/geom';
import { RUNWAYS, ll } from '../game/mapdata';
import { BaseSim, Cat, Exit, Flight, LevelDef, RW_NAME, Role, Tap, Zone } from './base';
import { circles, dubins, pathLen } from './dubins';

const AC = ll(113.914, 22.3163);
export const airP = (lon: number, lat: number): Pt => {
  const p = ll(lon, lat);
  return { x: p.x - AC.x, y: p.y - AC.y };
};
const rel = (p: Pt): Pt => ({ x: p.x - AC.x, y: p.y - AC.y });

/** Runways north, centre, south: [west end, east end]. */
export const RW: [Pt, Pt][] = [2, 1, 0].map((i) => [rel(RUNWAYS[i][0]), rel(RUNWAYS[i][1])]);

export interface Stack { id: string; name: string; p: Pt; h: number; from: Pt }
const deg = Math.PI / 180;
/** Holding stacks: schematic positions, real reporting-point names. */
export const STACKS: Stack[] = [
  { id: 'SIERA', name: 'SIERA', p: { x: -19, y: 30 }, h: -70 * deg, from: { x: -34, y: 52 } },
  { id: 'CANTO', name: 'CANTO', p: { x: -9, y: 46 }, h: -80 * deg, from: { x: -12, y: 84 } },
  { id: 'ABBEY', name: 'ABBEY', p: { x: 20, y: 27 }, h: -110 * deg, from: { x: 38, y: 40 } },
  { id: 'BETTY', name: 'BETTY', p: { x: 8, y: 44 }, h: -95 * deg, from: { x: 13, y: 84 } },
];
const EXITS: Record<Exit, Pt> = { E: { x: 44, y: 14 }, S: { x: 2, y: 92 }, W: { x: -44, y: 40 }, N: { x: -10, y: -52 } };
export const STACK_CAP = 4;

const R = 2.3; // turn radius, km
const ROLL = 2.9; // distance from the threshold to vacating

/** Speed (km per game second) by distance still to fly to the threshold. */
const spd = (d: number) => (d > 18 ? 0.95 : d > 4 ? 0.5 + (0.45 * (d - 4)) / 14 : 0.5);
// time to fly the last d kilometres, tabulated
const STEP = 0.1;
const TT: number[] = [0];
for (let i = 1; i < 6000; i++) TT.push(TT[i - 1] + STEP / spd(i * STEP));
const timeFor = (d: number) => {
  const f = clamp(d / STEP, 0, TT.length - 1.001);
  const i = Math.floor(f);
  return TT[i] + (TT[i + 1] - TT[i]) * (f - i);
};
const distFor = (t: number) => {
  let lo = 0;
  let hi = TT.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (TT[m] <= t) lo = m;
    else hi = m;
  }
  return (lo + (t - TT[lo]) / (TT[hi] - TT[lo])) * STEP;
};

interface Slot { t: number; kind: 'A' | 'D'; cat: Cat; id: number }
/** Seconds needed between two movements on one runway. */
export function gap(a: { kind: 'A' | 'D'; cat: Cat }, b: { kind: 'A' | 'D'; cat: Cat }): number {
  if (a.kind === 'A' && b.kind === 'A') return a.cat === 'S' ? (b.cat === 'S' ? 9 : b.cat === 'H' ? 12 : 16) : a.cat === 'H' ? (b.cat === 'M' ? 12.5 : 9) : 8;
  if (a.kind === 'D' && b.kind === 'D') return a.cat === 'S' ? 11 : a.cat === 'H' && b.cat === 'M' ? 9.5 : 7;
  return a.kind === 'D' ? 7 : 6;
}

export type AState = 'star' | 'hold' | 'vector' | 'orbit' | 'final' | 'roll' | 'missed' | 'line' | 'take' | 'climb';

export interface Plane {
  id: number;
  f: Flight;
  arr: boolean;
  st: AState;
  path: Poly;
  s: number;
  x: number;
  y: number;
  h: number;
  alt: number;
  talt: number;
  v: number;
  age: number;
  /** seconds of fuel before it has to divert */
  fuel: number;
  stack: string | null;
  runway: number;
  slot: number;
  /** emergency: 0 none, 1 declared, 2 acknowledged and services standing by */
  sos: 0 | 1 | 2;
  sosText: string;
  avoid: number;
  rough: number;
  trail: Pt[];
  gone: boolean;
  tail: number;
}

export interface Strip { id: number; f: Flight; wait: number }
export interface Storm { x: number; y: number; r: number; vx: number; vy: number; seed: number; until: number }
export interface LandPlan { pts: Pt[]; slot: number; wait: number; natural: number }

export class AirSim extends BaseSim {
  planes: Plane[] = [];
  strips: Strip[] = [];
  storms: Storm[] = [];
  /** landing direction: 07 (towards the east) or 25 */
  dir: 7 | 25 = 7;
  /** direction the wind asks for */
  wind: 7 | 25 = 7;
  windT = 0;
  slots: Slot[][] = [[], [], []];
  closedUntil = [0, 0, 0];
  diverted = 0;
  conflicts = 0;
  arrMul = 1;
  depMul = 1;
  private nextId = 1;
  private arrT = 2;
  private depT = 4;
  private pairs = new Map<string, number>();

  constructor(level: LevelDef) {
    super(level);
    for (let i = 0; i < (level.waiting || 0); i++) {
      const p = this.spawn();
      const st = STACKS[i % STACKS.length];
      this.enterHold(p, st, true);
      p.s = this.rand() * p.path.len;
      p.age = 10 + this.rand() * 20;
      this.pose(p);
      p.trail = [];
    }
    this.start();
  }

  // ---------------------------------------------------------------- runways

  role(i: number): Role {
    return this.closedUntil[i] > this.t ? 'X' : this.rw[i];
  }

  /** Threshold and landing heading for the direction in use. */
  thr(i: number, dir = this.dir): { p: Pt; h: number; end: Pt } {
    const [a, b] = RW[i];
    const [p, e] = dir === 7 ? [a, b] : [b, a];
    return { p, end: e, h: Math.atan2(e.y - p.y, e.x - p.x) };
  }

  rwName(i: number): string {
    return (this.dir === 7 ? ['07L', '07C', '07R'] : ['25R', '25C', '25L'])[i];
  }

  /** Earliest time at or after t0 that leaves the required gaps to everything already booked. */
  private freeSlot(i: number, t0: number, kind: 'A' | 'D', cat: Cat, skip = -1): number {
    const S = this.slots[i].filter((q) => q.id !== skip).sort((a, b) => a.t - b.t);
    let t = Math.max(t0, this.closedUntil[i] > this.t ? this.closedUntil[i] + 2 : 0);
    for (const q of S) {
      const before = gap({ kind, cat }, q);
      const after = gap(q, { kind, cat });
      if (t + before <= q.t) break;
      t = Math.max(t, q.t + after);
    }
    return t;
  }

  private book(i: number, t: number, kind: 'A' | 'D', cat: Cat, id: number) {
    this.slots[i].push({ t, kind, cat, id });
  }

  private unbook(id: number) {
    for (const s of this.slots) for (let k = s.length - 1; k >= 0; k--) if (s[k].id === id && s[k].t > this.t) s.splice(k, 1);
  }

  /** Path and landing time for an aircraft cleared to a runway now. */
  plan(p: Plane, i: number, minT = 0): LandPlan {
    const th = this.thr(i);
    const back = (d: number): Pt => ({ x: th.p.x - Math.cos(th.h) * d, y: th.p.y - Math.sin(th.h) * d });
    const build = (from: Pt, h: number, J: number) => dubins(from, h, back(J), th.h, R);
    const here = { x: p.x, y: p.y };
    const J0 = 9;
    const J1 = 23;
    let pts = build(here, p.h, J0);
    const natural = this.t + timeFor(pathLen(pts) + J0);
    const slot = this.freeSlot(i, Math.max(natural, minT), 'A', p.f.cat, p.id);
    // stretch the path so it arrives at the slot: first circles on the spot, then a longer final
    let need = distFor(slot - this.t) - (pathLen(pts) + J0);
    let J = J0;
    if (need > 0.2) {
      const turn = 2 * Math.PI * R;
      const room = pathLen(build(here, p.h, J1)) + J1 - (pathLen(pts) + J0);
      let n = 0;
      while (need > n * turn + Math.max(0, room)) n++;
      need -= n * turn;
      const want = pathLen(pts) + J0 + Math.max(0, need);
      let lo = J0;
      let hi = J1;
      for (let k = 0; k < 18; k++) {
        const m = (lo + hi) / 2;
        if (pathLen(build(here, p.h, m)) + m < want) lo = m;
        else hi = m;
      }
      J = (lo + hi) / 2;
      pts = build(here, p.h, J);
      if (n > 0) pts = [here, ...circles(here, p.h, n, R, 1), ...pts.slice(1)];
    }
    const fin: Pt[] = [];
    for (let d = J; d > 0; d -= 0.35) fin.push(back(d));
    for (let d = 0; d <= ROLL; d += 0.15) fin.push(back(-d));
    return { pts: pts.concat(fin.slice(1)), slot, wait: slot - natural, natural };
  }

  clear(p: Plane, i: number) {
    if (p.gone || this.role(i) === 'X') return;
    this.unbook(p.id);
    let pl = this.plan(p, i);
    if (p.sos) {
      // an emergency takes the first possible slot: whoever is in the way is moved back
      const moved: Plane[] = [];
      for (const q of this.slots[i].slice()) {
        const o = this.planes.find((z) => z.id === q.id);
        if (!o || o.st !== 'final' || o.sos || this.dtg(o) < 7) continue;
        if (Math.abs(q.t - pl.natural) < 17) {
          moved.push(o);
          this.unbook(o.id);
        }
      }
      pl = this.plan(p, i);
      this.fly(p, pl, i);
      for (const o of moved) this.fly(o, this.plan(o, i), i);
    } else this.fly(p, pl, i);
    this.sfx.push('chime');
    this.hintDone++;
  }

  private fly(p: Plane, pl: LandPlan, i: number) {
    this.book(i, pl.slot, 'A', p.f.cat, p.id);
    p.path = new Poly(pl.pts);
    p.s = 0;
    p.st = 'final';
    p.stack = null;
    p.runway = i;
    p.slot = pl.slot;
  }

  /** Distance still to fly to the threshold. */
  dtg(p: Plane): number {
    return p.st === 'final' ? p.path.len - ROLL - p.s : Infinity;
  }

  // ---------------------------------------------------------------- arrivals

  private spawn(): Plane {
    const f = this.gen.next();
    const from = f.dir === 'E' ? 'ABBEY' : f.dir === 'S' ? (this.rand() < 0.6 ? 'BETTY' : 'CANTO') : f.dir === 'W' ? 'SIERA' : this.rand() < 0.5 ? 'CANTO' : 'SIERA';
    let st = STACKS.find((q) => q.id === from)!;
    // that stack is full: it is sent to the emptiest of the others instead
    const held = (id: string) => this.planes.filter((q) => q.stack === id).length;
    if (held(st.id) >= STACK_CAP) st = STACKS.slice().sort((a, b) => held(a.id) - held(b.id))[0];
    const h = Math.atan2(st.p.y - st.from.y, st.p.x - st.from.x);
    const p: Plane = {
      id: this.nextId++, f, arr: true, st: 'star', path: new Poly([st.from, st.p]), s: 0, x: st.from.x, y: st.from.y, h, alt: 13, talt: 12, v: 0.9,
      age: 0, fuel: 250 + this.rand() * 90, stack: st.id, runway: -1, slot: 0, sos: 0, sosText: '', avoid: 0, rough: 0, trail: [], gone: false, tail: 0,
    };
    this.toFix(p, st);
    this.planes.push(p);
    return p;
  }

  private toFix(p: Plane, st: Stack) {
    p.path = new Poly(dubins({ x: p.x, y: p.y }, p.h, st.p, st.h, R));
    p.s = 0;
    p.st = 'star';
    p.stack = st.id;
    p.runway = -1;
    p.talt = 9 + this.stackLoad(st.id);
  }

  stackLoad(id: string): number {
    return this.planes.filter((q) => q.stack === id && q.st === 'hold').length;
  }

  private enterHold(p: Plane, st: Stack, set = false) {
    const leg = 5.5;
    const a = st.p;
    const c = Math.cos(st.h);
    const s = Math.sin(st.h);
    const pts: Pt[] = [];
    for (let i = 0; i <= 12; i++) pts.push({ x: a.x + (c * leg * i) / 12, y: a.y + (s * leg * i) / 12 });
    let e = pts[pts.length - 1];
    pts.push(...circles(e, st.h, 1, R, 1).slice(0, Math.ceil((2 * Math.PI * R) / 0.35 / 2)));
    e = pts[pts.length - 1];
    for (let i = 1; i <= 12; i++) pts.push({ x: e.x - (c * leg * i) / 12, y: e.y - (s * leg * i) / 12 });
    e = pts[pts.length - 1];
    pts.push(...circles(e, st.h + Math.PI, 1, R, 1).slice(0, Math.ceil((2 * Math.PI * R) / 0.35 / 2)));
    pts.push({ ...a });
    p.talt = 7 + this.stackLoad(st.id);
    p.path = new Poly(pts);
    p.s = 0;
    p.st = 'hold';
    p.stack = st.id;
    if (set) p.alt = p.talt;
  }

  hold(p: Plane, id: string) {
    if (p.gone) return;
    this.unbook(p.id);
    this.toFix(p, STACKS.find((q) => q.id === id)!);
    this.sfx.push('snap');
  }

  /** Fly to any point on the map, then circle there. */
  vectorPath(p: Plane, to: Pt): Pt[] {
    const h = Math.atan2(to.y - p.y, to.x - p.x);
    return dubins({ x: p.x, y: p.y }, p.h, to, h, R);
  }

  vector(p: Plane, to: Pt) {
    if (p.gone || !this.orderable(p)) return;
    this.unbook(p.id);
    p.path = new Poly(this.vectorPath(p, to));
    p.s = 0;
    p.st = 'vector';
    p.stack = null;
    p.runway = -1;
    p.talt = clamp(p.alt, 5.5, 8);
    this.sfx.push('snap');
    this.hintDone++;
  }

  private missed(p: Plane, why: string) {
    this.unbook(p.id);
    const th = this.thr(p.runway);
    const h = p.h;
    // straight ahead, then out over the sea to the south to be fitted in again
    const a = { x: p.x + Math.cos(h) * 7, y: p.y + Math.sin(h) * 7 };
    const to = { x: th.p.x * 0 + (this.dir === 7 ? 13 : -13), y: 15 };
    p.path = new Poly([{ x: p.x, y: p.y }, ...dubins(a, h, to, Math.atan2(to.y - a.y, to.x - a.x), R)]);
    p.s = 0;
    p.st = 'missed';
    p.talt = 4.5;
    p.runway = -1;
    p.stack = null;
    this.pen.incident += p.f.pax * 0.5;
    this.alert(`${p.f.code} 復飛：${why}`, 'warn');
  }

  orderable(p: Plane): boolean {
    if (!p.arr || p.gone || p.st === 'roll') return false;
    return !(p.st === 'final' && this.dtg(p) < 5);
  }

  emergency(kind: 0 | 1 | 2) {
    const c = this.planes.filter((p) => p.arr && !p.sos && !p.gone && p.st !== 'roll' && !(p.st === 'final' && this.dtg(p) < 20));
    if (!c.length) return;
    const p = c[Math.floor(this.rand() * c.length)];
    p.sos = 1;
    p.sosText = ['機上有乘客病危', '一具引擎失效', '燃油不足'][kind];
    p.fuel = Math.min(p.fuel, 110);
    this.alert(`MAYDAY ${p.f.code}：${p.sosText} — 點擊，再優先落地`, 'warn');
  }

  shear() {
    const c = this.planes.filter((p) => p.st === 'final' && this.dtg(p) < 9 && this.dtg(p) > 1.5 && !p.sos);
    if (c.length) this.missed(c[Math.floor(this.rand() * c.length)], '風切變');
  }

  closeRunway(i: number, secs: number, why: string) {
    this.closedUntil[i] = this.t + secs;
    for (const p of this.planes) if (p.st === 'final' && p.runway === i && this.dtg(p) > 0) this.missed(p, '跑道關閉');
    for (const p of this.planes) if (p.st === 'line' && p.runway === i) p.slot = this.freeSlot(i, this.closedUntil[i] + 2, 'D', p.f.cat, p.id);
    this.alert(`${RW_NAME[i]}關閉：${why}`, 'warn');
  }

  turnWind(to: 7 | 25) {
    this.wind = to;
    this.windT = 0;
    this.alert(`轉風向：點擊風向標，改用 ${to === 7 ? '07' : '25'} 方向`, 'warn');
  }

  /** Change landing direction. Aircraft close in finish; the others are fitted in again. */
  turnRunways() {
    this.dir = this.dir === 7 ? 25 : 7;
    for (const p of this.planes) {
      if (p.st !== 'final' || this.dtg(p) < 9) continue;
      this.unbook(p.id);
      let best = STACKS[0];
      for (const q of STACKS) if (Math.hypot(q.p.x - p.x, q.p.y - p.y) < Math.hypot(best.p.x - p.x, best.p.y - p.y)) best = q;
      this.toFix(p, best);
    }
    this.alert(`已改用 ${this.dir === 7 ? '07' : '25'} 方向起降`, 'good');
    this.sfx.push('snap');
    this.hintDone++;
  }

  // ---------------------------------------------------------------- departures

  depart(id: number, i: number) {
    const k = this.strips.findIndex((q) => q.id === id);
    if (k < 0 || !this.canDepart(i)) return;
    const q = this.strips.splice(k, 1)[0];
    const th = this.thr(i);
    const t = this.freeSlot(i, this.t + 3, 'D', q.f.cat);
    const p: Plane = {
      id, f: q.f, arr: false, st: 'line', path: new Poly([th.p, th.end]), s: 0, x: th.p.x, y: th.p.y, h: th.h, alt: 0, talt: 0, v: 0,
      age: q.wait, fuel: 999, stack: null, runway: i, slot: t, sos: 0, sosText: '', avoid: 0, rough: 0, trail: [], gone: false, tail: 0,
    };
    this.book(i, t, 'D', q.f.cat, id);
    this.planes.push(p);
    this.sfx.push('chime');
    this.hintDone++;
  }

  canDepart(i: number): boolean {
    const r = this.role(i);
    return r === 'D' || r === 'M';
  }

  depSlot(i: number, cat: Cat): number {
    return this.freeSlot(i, this.t + 3, 'D', cat) - this.t;
  }

  private roll(p: Plane) {
    const th = this.thr(p.runway);
    const out = { x: th.p.x + Math.cos(th.h) * 9, y: th.p.y + Math.sin(th.h) * 9 };
    const ex = EXITS[p.f.dir];
    const pts: Pt[] = [];
    for (let i = 0; i <= 30; i++) pts.push({ x: th.p.x + Math.cos(th.h) * 0.3 * i, y: th.p.y + Math.sin(th.h) * 0.3 * i });
    pts.push(...dubins(out, th.h, ex, Math.atan2(ex.y - out.y, ex.x - out.x), R).slice(1));
    p.path = new Poly(pts);
    p.s = 0;
    p.st = 'take';
    p.talt = 15;
  }

  // ---------------------------------------------------------------- orders offered to the player

  zones(id: number, strip: boolean): Zone[] {
    const z: Zone[] = [];
    if (strip) {
      const q = this.strips.find((o) => o.id === id);
      if (!q) return z;
      for (let i = 0; i < 3; i++) {
        if (!this.canDepart(i)) continue;
        const th = this.thr(i);
        const w = this.depSlot(i, q.f.cat);
        z.push({
          key: `d${i}`, runway: i, x: th.p.x, y: th.p.y, tone: 'dep', label: `${this.rwName(i)} 起飛`,
          note: w > 4.5 ? `等 ${Math.round(w)} 秒空檔` : '即時起飛', exec: () => this.depart(id, i),
        });
      }
      return z;
    }
    const p = this.planes.find((o) => o.id === id);
    if (!p || !this.orderable(p)) return z;
    for (let i = 0; i < 3; i++) {
      const r = this.role(i);
      if (!(r === 'A' || r === 'M' || (p.sos && r === 'D'))) continue;
      const th = this.thr(i);
      let cached: LandPlan | null = null;
      let at = -9;
      const plan = () => {
        if (!cached || this.t - at > 0.4) {
          cached = this.plan(p, i);
          at = this.t;
        }
        return cached;
      };
      z.push({
        key: `r${i}`, runway: i, x: th.p.x, y: th.p.y, tone: 'land', label: `${this.rwName(i)} 落地`,
        get note() {
          const pl = plan();
          return pl.wait > 2.5 ? `${Math.round(pl.slot - sim.t)} 秒後落地（繞 ${Math.round(pl.wait)} 秒）` : `${Math.round(pl.slot - sim.t)} 秒後落地`;
        },
        path: () => plan().pts,
        exec: () => this.clear(p, i),
      });
    }
    const sim = this;
    for (const s of STACKS) {
      if (p.stack === s.id) continue;
      const n = this.planes.filter((q) => q.stack === s.id).length;
      if (n >= STACK_CAP) continue;
      z.push({ key: s.id, x: s.p.x, y: s.p.y, tone: 'hold', label: '盤旋等候', note: `${s.name}　${n}／${STACK_CAP} 架`, path: () => dubins({ x: p.x, y: p.y }, p.h, s.p, s.h, R), exec: () => this.hold(p, s.id) });
    }
    return z;
  }

  taps(): Tap[] {
    const out: Tap[] = [];
    for (const p of this.planes) {
      if (p.sos !== 1) continue;
      out.push({
        x: p.x, y: p.y,
        exec: () => {
          p.sos = 2;
          this.alert(`${p.f.code}：消防救護已待命，盡快安排落地`, 'good');
        },
      });
    }
    return out;
  }

  /** Is a path through a thunderstorm? */
  stormy(pts: Pt[]): boolean {
    return pts.some((q) => this.storms.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < s.r * 0.85));
  }

  // ---------------------------------------------------------------- running

  private pose(p: Plane) {
    const q = p.path.at(p.s);
    p.x = q.x;
    p.y = q.y;
    const t = p.path.tan(clamp(p.s, 0.03, p.path.len - 0.03));
    p.h = Math.atan2(t.y, t.x);
  }

  protected tick(dt: number) {
    const L = this.level;
    // ---- new traffic
    this.arrT -= dt;
    if (this.arrT <= 0 && L.arr > 0) {
      this.arrT = (60 / (L.arr * this.demand('arr') * this.arrMul)) * (0.55 + this.rand() * 0.9);
      if (this.planes.filter((p) => p.arr).length < 26) this.spawn();
    }
    this.depT -= dt;
    if (this.depT <= 0 && L.dep > 0) {
      this.depT = (60 / (L.dep * this.demand('dep') * this.depMul)) * (0.55 + this.rand() * 0.9);
      if (this.strips.length < 12) this.strips.push({ id: this.nextId++, f: this.gen.next(), wait: 0 });
    }
    for (const q of this.strips) {
      q.wait += dt;
      if (q.wait > 30) this.pen.delay += Math.min(q.f.pax * 0.006, 1.6) * dt;
    }
    for (const s of this.slots) for (let i = s.length - 1; i >= 0; i--) if (s[i].t < this.t - 20) s.splice(i, 1);
    // ---- weather
    for (const s of this.storms) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    this.storms = this.storms.filter((s) => this.t < s.until);
    if (this.wind !== this.dir) {
      this.windT += dt;
      // landing with the wind behind: after a little grace, approaches start to fail
      if (this.windT > 14 && Math.floor(this.windT / 9) !== Math.floor((this.windT - dt) / 9)) {
        const c = this.planes.find((p) => p.st === 'final' && this.dtg(p) < 6 && this.dtg(p) > 1 && !p.sos);
        if (c) this.missed(c, '順風過大');
      }
    } else this.windT = 0;

    for (const p of this.planes) this.move(p, dt);
    this.separate(dt);
    this.planes = this.planes.filter((p) => !p.gone);
    this.mind(dt);
  }

  private move(p: Plane, dt: number) {
    p.age += dt;
    p.tail -= dt;
    if (p.tail <= 0 && p.st !== 'line' && p.st !== 'roll') {
      p.tail = 1.1;
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > 7) p.trail.shift();
    }
    p.alt += clamp(p.talt + (p.avoid > 0 ? 1.4 : 0) - p.alt, -0.28 * dt, 0.3 * dt);
    if (p.avoid > 0) p.avoid -= dt;

    if (p.arr && p.st !== 'roll') {
      p.fuel -= dt;
      const over = p.age - 105;
      if (over > 0) this.pen.delay += p.f.pax * 0.005 * dt * (p.sos ? 2 : 1);
      if (p.sos === 0 && p.fuel < 45 && p.st !== 'final') {
        p.sos = 1;
        p.sosText = '燃油不足';
        this.alert(`${p.f.code} 燃油不足 — 優先落地`, 'warn');
      }
      if (p.fuel <= 0 && p.st !== 'final') {
        p.gone = true;
        this.unbook(p.id);
        this.diverted++;
        this.pen.incident += p.f.pax * 1.2;
        this.fx.push({ x: p.x, y: p.y, text: '備降他場', color: '#ff7a86', t: 0 });
        this.alert(`${p.f.code} 被迫備降其他機場`, 'warn');
        return;
      }
      const wet = this.storms.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r * 0.85);
      if (wet && p.alt < 14) {
        p.rough += dt;
        this.pen.incident += p.f.pax * 0.03 * dt;
      }
    }

    switch (p.st) {
      case 'star':
      case 'vector':
      case 'missed': {
        p.v = p.st === 'missed' ? 0.7 : 0.95;
        p.s += p.v * dt;
        if (p.s >= p.path.len) {
          if (p.st === 'star') {
            p.s = p.path.len;
            this.pose(p);
            this.enterHold(p, STACKS.find((q) => q.id === p.stack)!);
          } else {
            p.s = p.path.len;
            this.pose(p);
            p.st = 'orbit';
            p.path = new Poly([{ x: p.x, y: p.y }, ...circles({ x: p.x, y: p.y }, p.h, 1, R, 1)]);
            p.s = 0;
          }
        }
        break;
      }
      case 'hold':
      case 'orbit':
        p.v = 0.7;
        p.s += p.v * dt;
        if (p.s >= p.path.len) p.s -= p.path.len;
        break;
      case 'final': {
        const d = this.dtg(p);
        p.v = spd(Math.max(0, d));
        p.s += p.v * dt;
        // three-degree slope close in, a shelf further out
        p.talt = Math.max(0, Math.min(d * 0.21, 6.5));
        if (p.alt > d * 0.3 + 1) p.alt -= 0.5 * dt;
        if (d <= 0.05) {
          p.st = 'roll';
          p.alt = 0;
          this.carried += p.f.pax;
          this.flights++;
          this.fx.push({ x: p.x, y: p.y, text: p.f.cargo ? '貨機 ✓' : `+${p.f.pax}`, color: '#7ff1d0', t: 0 });
          if (p.sos) {
            this.carried += Math.round(p.f.pax * 0.5);
            this.alert(`${p.f.code} 安全落地`, 'good');
          }
        }
        break;
      }
      case 'roll':
        p.v = Math.max(0.14, p.v - 0.075 * dt);
        p.s += p.v * dt;
        if (p.s >= p.path.len) p.gone = true;
        break;
      case 'line':
        if (this.role(p.runway) === 'X') break;
        if (this.t >= p.slot) {
          this.roll(p);
          this.carried += p.f.pax;
          this.flights++;
        }
        break;
      case 'take':
        p.v = Math.min(0.95, p.v + 0.11 * dt);
        p.s += p.v * dt;
        if (p.s > 2.6) {
          p.st = 'climb';
          this.fx.push({ x: p.x, y: p.y, text: p.f.cargo ? '貨機 ✓' : `+${p.f.pax}`, color: '#ffc98a', t: 0 });
        }
        break;
      case 'climb':
        p.v = Math.min(1.15, p.v + 0.08 * dt);
        p.s += p.v * dt;
        if (p.s >= p.path.len - 0.1) p.gone = true;
        break;
    }
    if (!p.gone && p.st !== 'line') this.pose(p);
  }

  /** Aircraft the player has sent too close together: one climbs out of the way, at a cost. */
  private separate(dt: number) {
    const c = this.planes.filter((p) => !p.gone && (p.st === 'vector' || p.st === 'orbit' || p.st === 'missed' || p.st === 'climb' || (p.st === 'final' && this.dtg(p) > 11)));
    for (const [k, v] of this.pairs) {
      if (v - dt <= 0) this.pairs.delete(k);
      else this.pairs.set(k, v - dt);
    }
    for (let i = 0; i < c.length; i++) {
      for (let j = i + 1; j < c.length; j++) {
        const a = c[i];
        const b = c[j];
        if (Math.abs(a.x - b.x) > 1.6 || Math.abs(a.y - b.y) > 1.6 || Math.hypot(a.x - b.x, a.y - b.y) > 1.6) continue;
        if (Math.abs(a.alt - b.alt) > 0.7) continue;
        const k = `${a.id}-${b.id}`;
        if (this.pairs.has(k)) continue;
        this.pairs.set(k, 20);
        // the one further from landing gives way
        const y = this.dtg(a) < this.dtg(b) ? b : a;
        y.avoid = 7;
        this.conflicts++;
        this.pen.incident += 60;
        this.fx.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, text: '自動避讓', color: '#ff7a86', t: 0 });
        this.sfx.push('alert');
      }
    }
  }

  private mind(dt: number) {
    const arr = this.planes.filter((p) => p.arr && p.st !== 'roll');
    const late = arr.filter((p) => p.age > 105).length;
    const sos = arr.filter((p) => p.sos && p.st !== 'final').length;
    const rough = arr.filter((p) => this.storms.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r * 0.85)).length;
    const q = this.strips.filter((s) => s.wait > 30).length;
    const hold = arr.filter((p) => p.st === 'hold').length;
    this.feel(
      dt,
      100 - late * 9 - sos * 14 - rough * 10 - q * 6 - Math.max(0, hold - 4) * 4,
      sos ? '有航班求助，等緊安排' : rough ? '穿越雷暴，機艙顛簸' : late > 2 ? '空中盤旋太耐，乘客不滿' : q > 2 ? '跑道前排長龍，乘客等得悶'
        : hold > 5 ? '盤旋航班偏多' : late ? '部分航班延誤' : '航班準時，乘客滿意',
    );
  }
}
