// Ground position: surface movement control. The player drags arrivals to a stand group and
// departures to a runway. Taxiing aircraft keep their distance and give way at merges by
// themselves; the work is in choosing stands, timing pushbacks and keeping queues short.

import { Poly, Pt, clamp } from '../game/geom';
import { BaseSim, Flight, LevelDef, RW_NAME, Role, Tap, Zone } from './base';
import { FEdge, FIELD, FNode, Group, RW0, RWV, Stand, W } from './field';

const GAP = 0.1;
const LEN = { M: 0.27, H: 0.33, S: 0.38 };
const TURN = { M: 58, H: 78, S: 100 };
const FAR = -18; // where arrivals appear, on the extended centre-line

export type GState = 'appr' | 'land' | 'taxi' | 'stand' | 'push' | 'line' | 'around';

export interface Craft {
  id: number;
  f: Flight;
  arr: boolean;
  st: GState;
  /** runway landing on or leaving from (-1: none chosen) */
  rw: number;
  route: FEdge[];
  ri: number;
  /** nose position on the current edge, or along `path` off the taxi network */
  s: number;
  path: Poly | null;
  v: number;
  len: number;
  x: number;
  y: number;
  h: number;
  alt: number;
  odo: number;
  held: { node: FNode; at: number }[];
  stand: Stand | null;
  exit: number;
  age: number;
  /** on stand: seconds of turnaround done, and needed */
  turn: number;
  need: number;
  ready: boolean;
  order: number;
  queued: boolean;
  qt: number;
  stuck: 0 | 1 | 2;
  stuckT: number;
  sos: 0 | 1 | 2;
  still: number;
  gone: boolean;
}

/** LS2 and the southbound link cross on the level: straight over only, so nothing can circle. */
const allowed = (a: FEdge | null, b: FEdge) => !(a && ((a.name.startsWith('LS2') && b.name === 'sl3') || (a.name === 'sl2' && b.name.startsWith('LS2'))));

export class GroundSim extends BaseSim {
  craft: Craft[] = [];
  arounds = 0;
  /** why aircraft went around, for tuning */
  why: Record<string, number> = {};
  closed: { rw: number; until: number; tapped: boolean }[] = [];
  /** red lightning warning: nobody may work on the apron */
  stormUntil = 0;
  arrMul = 1;
  depMul = 1;
  private nextId = 1;
  private arrT = 2;
  private lastArr = [-99, -99, -99];
  private lastDep = [-99, -99, -99];
  private heavyDep = [false, false, false];
  busy: (Craft | null)[] = [null, null, null];

  constructor(level: LevelDef) {
    super(level);
    for (const n of FIELD.nodes.values()) n.token = null;
    for (const e of FIELD.edges) e.occ = [];
    for (const s of FIELD.stands) s.ac = null;
    const list = this.groups().flatMap((g) => g.stands.map((s) => ({ g, s })));
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    for (const { g, s } of list.slice(0, level.parked || 0)) {
      let f = this.gen.next({ cargo: g.cargo });
      while (f.cat === 'S' && !g.big) f = this.gen.next({ cargo: g.cargo });
      const c = this.make(f, true);
      this.park(c, s);
      c.turn = c.need * (0.25 + this.rand() * 0.8);
    }
    this.occupy();
    this.start();
  }

  groups(): Group[] {
    return FIELD.groups.filter((g) => !this.level.noStands?.includes(g.id));
  }

  get apronShut() {
    return this.stormUntil > this.t;
  }

  role(i: number): Role {
    return this.closed.some((q) => q.rw === i) ? 'X' : this.rw[i];
  }

  private make(f: Flight, arr: boolean): Craft {
    const c: Craft = {
      id: this.nextId++, f, arr, st: 'appr', rw: -1, route: [], ri: 0, s: 0, path: null, v: 0, len: LEN[f.cat], x: 0, y: 0, h: 0, alt: 0, odo: 0, held: [],
      stand: null, exit: -1, age: 0, turn: 0, need: 0, ready: false, order: -1, queued: false, qt: 0, stuck: 0, stuckT: 0, sos: 0, still: 0, gone: false,
    };
    this.craft.push(c);
    return c;
  }

  // ---------------------------------------------------------------- routes

  /** Cheapest way from the end of an edge to a node, going round queues where that is quicker. */
  private plan(after: FEdge | null, from: FNode, goal: FNode): FEdge[] | null {
    const dist = new Map<number, number>();
    const prev = new Map<number, FEdge | null>();
    const open: { e: FEdge; d: number }[] = [];
    const push = (e: FEdge, d: number, p: FEdge | null) => {
      if (e.kind === 'spur' && e.to !== goal) return;
      if (!allowed(p || after, e)) return;
      const c = d + e.len * e.cost + e.occ.length * 0.35;
      if (c < (dist.get(e.id) ?? Infinity)) {
        dist.set(e.id, c);
        prev.set(e.id, p);
        open.push({ e, d: c });
      }
    };
    for (const e of from.outs) push(e, 0, null);
    while (open.length) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (open[i].d < open[k].d) k = i;
      const { e, d } = open.splice(k, 1)[0];
      if (d > (dist.get(e.id) ?? Infinity)) continue;
      if (e.to === goal) {
        const out: FEdge[] = [];
        for (let q: FEdge | null = e; q; q = prev.get(q.id) ?? null) out.push(q);
        return out.reverse();
      }
      for (const n of e.to.outs) push(n, d, e);
    }
    return null;
  }

  /** Last edge the aircraft is already committed to: new routes start after it. */
  private committed(c: Craft): number {
    let k = c.ri;
    for (const h of c.held) for (let i = c.ri; i < c.route.length - 1; i++) if (c.route[i].to === h.node) k = Math.max(k, i + 1);
    // too close to the next node to choose again
    if (k === c.ri && c.route[c.ri] && c.route[c.ri].len - c.s < 0.12 && c.ri + 1 < c.route.length) k = c.ri + 1;
    return k;
  }

  private tailEdge(c: Craft): FEdge | null {
    if (c.route.length) return c.route[this.committed(c)];
    if (c.exit >= 0) return FIELD.exits[c.exit].edge;
    return null;
  }

  routeTo(c: Craft, goal: FNode): FEdge[] | null {
    const e = this.tailEdge(c);
    if (e) return this.plan(e, e.to, goal);
    if (c.st === 'appr' || c.st === 'land') {
      // not yet down: from the exit it will most likely take
      const x = FIELD.exits.find((q) => q.rw === c.rw && q.cargo === c.f.cargo && !(c.f.cat === 'M' ? false : !q.cargo && q.u < 2));
      return x ? this.plan(x.edge, x.edge.to, goal) : null;
    }
    return null;
  }

  private outFrom(c: Craft, goal: FNode): FEdge[] | null {
    const s = c.stand!;
    return this.plan(s.lane, s.spur.from, goal);
  }

  /** Free stand in a group for this aircraft, with the way there. */
  findStand(c: Craft, g: Group): { s: Stand; r: FEdge[] } | null {
    if (g.cargo !== c.f.cargo || (c.f.cat === 'S' && !g.big)) return null;
    let best: { s: Stand; r: FEdge[]; d: number } | null = null;
    for (const s of g.stands) {
      if (s.ac && s.ac !== c) continue;
      const r = this.routeTo(c, s.spur.to);
      if (!r) continue;
      const d = r.reduce((a, e) => a + e.len + e.occ.length * 0.3, 0);
      if (!best || d < best.d) best = { s, r, d };
    }
    return best;
  }

  entryFor(c: Craft, rw: number): { k: number; r: FEdge[] } | null {
    let best: { k: number; r: FEdge[]; d: number } | null = null;
    FIELD.entries.forEach((e, k) => {
      if (e.rw !== rw) return;
      const r = c.st === 'stand' ? this.outFrom(c, e.node) : this.routeTo(c, e.node);
      if (!r) return;
      const d = r.reduce((a, q) => a + q.len, 0);
      if (!best || d < best.d) best = { k, r, d };
    });
    return best;
  }

  // ---------------------------------------------------------------- orders

  assign(c: Craft, g: Group) {
    const q = this.findStand(c, g);
    if (!q || !c.arr || c.st === 'stand' || c.gone) return;
    if (c.stand && c.stand.ac === c) c.stand.ac = null;
    c.stand = q.s;
    q.s.ac = c;
    if (c.route.length) c.route = c.route.slice(0, this.committed(c) + 1).concat(q.r);
    this.sfx.push('snap');
    this.hintDone++;
  }

  release(c: Craft, rw: number) {
    if (c.arr || c.gone || c.stuck || this.queue(rw) === null) return;
    const q = this.entryFor(c, rw);
    if (!q) return;
    c.order = q.k;
    c.rw = rw;
    if (c.st !== 'stand') c.route = c.route.slice(0, this.committed(c) + 1).concat(q.r);
    this.sfx.push('chime');
    this.hintDone++;
  }

  /** Departures on their way to or waiting at a runway; null if it takes none. */
  queue(rw: number): number | null {
    const r = this.role(rw);
    const planned = this.rw[rw];
    if (r === 'A' || planned === 'X' || planned === 'A') return null;
    return this.craft.filter((c) => !c.arr && c.rw === rw && c.order >= 0 && c.st !== 'line').length;
  }

  canPick(c: Craft): boolean {
    if (c.gone || c.stuck || c.st === 'line' || c.st === 'around' || c.st === 'push') return false;
    if (c.arr) return c.st !== 'stand';
    if (c.st === 'stand') return c.ready && c.order < 0 && !this.level.autoDep;
    return !c.queued && c.ri < c.route.length - 1;
  }

  zones(id: number): Zone[] {
    const c = this.craft.find((q) => q.id === id);
    const z: Zone[] = [];
    if (!c || !this.canPick(c)) return z;
    if (c.arr) {
      for (const g of this.groups()) {
        const q = this.findStand(c, g);
        if (!q) continue;
        const free = g.stands.filter((s) => !s.ac).length;
        const secs = Math.round(q.r.reduce((a, e) => a + e.len, 0) / 0.34);
        z.push({
          key: g.id, x: g.x, y: g.y, tone: 'stand', label: `${g.name.replace('一號客運大樓 ', 'T1 ')}　${free}`, note: `${g.name}　空位 ${free}　滑行約 ${secs} 秒${g.remote ? '（巴士接駁）' : ''}`,
          path: () => this.preview(q.r), exec: () => this.assign(c, g),
        });
      }
      return z;
    }
    for (let i = 0; i < 3; i++) {
      const n = this.queue(i);
      if (n === null) continue;
      const q = this.entryFor(c, i);
      if (!q) continue;
      const p = W(RW0 + 0.35, RWV[i]);
      z.push({
        key: `rw${i}`, x: p.x, y: p.y, tone: 'dep', label: `${RW_NAME[i]}　排 ${n}`, note: `推出往${RW_NAME[i]}　前面 ${n} 架`,
        path: () => this.preview(q.r), exec: () => this.release(c, i),
      });
    }
    return z;
  }

  private preview(r: FEdge[]): Pt[] {
    return r.flatMap((e) => e.poly.pts);
  }

  taps(): Tap[] {
    const out: Tap[] = [];
    for (const c of this.craft) {
      if (c.stuck === 1) {
        out.push({ x: c.x, y: c.y, exec: () => { c.stuck = 2; c.stuckT = 7; this.sfx.push('snap'); this.alert(`拖車正前往 ${c.f.code}`, 'info'); } });
      }
      if (c.sos === 1) out.push({ x: c.x, y: c.y, exec: () => { c.sos = 2; this.sfx.push('snap'); this.alert(`救護車已出動，盡快安排 ${c.f.code} 泊位`, 'good'); } });
    }
    for (const q of this.closed) {
      if (q.tapped) continue;
      const p = W(0, RWV[q.rw]);
      out.push({ x: p.x, y: p.y, exec: () => { q.tapped = true; q.until = this.t + 9; this.sfx.push('snap'); this.alert('場務車正清理跑道', 'info'); } });
    }
    return out;
  }

  // ---------------------------------------------------------------- incidents

  breakdown() {
    const c = this.craft.filter((q) => q.st === 'taxi' && !q.stuck && !q.queued && q.ri < q.route.length - 1 && q.route[q.ri].kind === 'taxi');
    if (!c.length) return;
    const q = c[Math.floor(this.rand() * c.length)];
    q.stuck = 1;
    this.alert(`${q.f.code} 滑行時故障 — 點擊派拖車`, 'warn');
  }

  debris(rw: number) {
    if (this.rw[rw] === 'X' || this.closed.some((q) => q.rw === rw)) return;
    this.closed.push({ rw, until: Infinity, tapped: false });
    this.alert(`${RW_NAME[rw]}有異物 — 點擊派場務車`, 'warn');
  }

  lightning(secs: number) {
    this.stormUntil = this.t + secs;
    this.alert('紅色閃電警告：停機坪暫停作業', 'warn');
  }

  medical() {
    const c = this.craft.find((q) => q.arr && !q.sos && (q.st === 'appr' || q.st === 'land') && !q.f.cargo);
    if (!c) return;
    c.sos = 1;
    this.alert(`${c.f.code} 有乘客病危 — 點擊，再優先安排泊位`, 'warn');
  }

  // ---------------------------------------------------------------- stands

  private park(c: Craft, s: Stand) {
    c.st = 'stand';
    c.stand = s;
    s.ac = c;
    c.exit = -1;
    c.route = [s.lane.from.ins[0], s.lane, s.spur].filter(Boolean);
    c.ri = c.route.length - 1;
    c.s = s.spur.len;
    c.v = 0;
    c.turn = 0;
    const g = FIELD.groups.find((q) => q.id === s.group)!;
    c.need = (TURN[c.f.cat] + (c.f.cargo ? 18 : 0)) * (g.remote ? 1.25 : 1) * (0.9 + this.rand() * 0.25);
    c.held = [];
    this.pose(c);
  }

  /** Turnaround finished: the same aircraft is now a departure. */
  private outbound(c: Craft) {
    let f = this.gen.next({ cargo: c.f.cargo });
    f = { ...f, type: c.f.type, cat: c.f.cat, code: c.f.code.slice(0, 2) + f.code.slice(2), pax: c.f.cargo ? c.f.pax : Math.round(c.f.pax * (0.85 + this.rand() * 0.2)) };
    c.f = f;
    c.arr = false;
    c.ready = true;
    c.age = 0;
    c.sos = 0;
    if (this.level.autoDep) {
      this.release(c, 1);
      this.hintDone--;
    }
  }

  // ---------------------------------------------------------------- running

  private pose(c: Craft) {
    if (c.path) {
      const a = c.path.at(c.s);
      const t = c.path.tan(clamp(c.s, 0.03, c.path.len - 0.03));
      c.h = Math.atan2(t.y, t.x);
      c.x = a.x - (t.x * c.len) / 2;
      c.y = a.y - (t.y * c.len) / 2;
      return;
    }
    const n = c.route[c.ri].poly.at(c.s);
    let back = c.len - c.s;
    let i = c.ri;
    while (back > 0 && i > 0) {
      i--;
      back -= c.route[i].len;
    }
    const t = c.route[i].poly.at(Math.max(0, -back));
    if (Math.hypot(n.x - t.x, n.y - t.y) > 0.04) c.h = Math.atan2(n.y - t.y, n.x - t.x);
    c.x = (n.x + t.x) / 2;
    c.y = (n.y + t.y) / 2;
  }

  private occupy() {
    for (const e of FIELD.edges) e.occ.length = 0;
    for (const c of this.craft) {
      if (c.path || c.gone || !c.route.length) continue;
      let rem = c.len;
      let hi = c.s;
      for (let i = c.ri; i >= 0 && rem > 0; i--) {
        const e = c.route[i];
        if (i < c.ri) hi = e.len;
        const lo = Math.max(0, hi - rem);
        e.occ.push({ ac: c, lo, hi });
        rem -= hi - lo;
      }
    }
  }

  /** Free distance ahead of an aircraft on its route, taking merge tokens as it goes. */
  private ahead(c: Craft): number {
    const R = c.route;
    let base = -c.s;
    let d = Infinity;
    for (let j = c.ri; j < R.length && base < 1.1; j++) {
      const e = R[j];
      for (const o of e.occ) {
        if (o.ac === c) continue;
        if (j === c.ri && o.hi < c.s + 0.01) continue;
        d = Math.min(d, base + o.lo - GAP);
      }
      const end = base + e.len;
      if (j === R.length - 1) {
        d = Math.min(d, end);
        break;
      }
      const n = e.to;
      if (n.token && n.token !== c) {
        d = Math.min(d, end - 0.2);
        break;
      }
      if (n.ins.length > 1 && n.token !== c) {
        if (d < end + 0.05 || end > 0.5) {
          // not its turn to ask yet: be ready to stop short of the merge
          d = Math.min(d, end - 0.2);
          break;
        }
        // never stop on a merge: there must be room for the whole aircraft beyond it
        let room = 0;
        let clear = true;
        for (let q = j + 1; q < R.length && room < c.len + 0.14; q++) {
          for (const o of R[q].occ) if (o.ac !== c && room + o.lo < c.len + 0.14) clear = false;
          room += R[q].len;
        }
        // someone already inside the merge from the other side
        for (const i of n.ins) for (const o of i.occ) if (o.ac !== c && i !== e && o.hi > i.len - 0.04) clear = false;
        if (!clear) {
          d = Math.min(d, end - 0.2);
          break;
        }
        n.token = c;
        c.held.push({ node: n, at: c.odo + end });
      }
      base = end;
    }
    return d;
  }

  private drive(c: Craft, dt: number) {
    if (c.stuck) {
      c.v = 0;
      if (c.stuck === 2 && (c.stuckT -= dt) <= 0) {
        c.stuck = 0;
        this.alert(`${c.f.code} 已修復`, 'good');
      }
      return;
    }
    const d = this.ahead(c);
    const e = c.route[c.ri];
    const vmax = e.kind === 'exit' ? 0.5 : e.kind === 'spur' ? 0.2 : 0.38;
    const next = c.route[c.ri + 1];
    const near = next && next.kind === 'spur' && e.len - c.s < 0.25 ? 0.24 : vmax;
    const allow = d > 0.004 ? Math.sqrt(2 * 0.22 * d) : 0;
    const target = Math.min(near, allow);
    c.v = c.v < target ? Math.min(target, c.v + 0.2 * dt) : Math.max(target, c.v - 0.6 * dt);
    const adv = Math.min(c.v * dt, Math.max(0, d));
    c.s += adv;
    c.odo += adv;
    while (c.s >= c.route[c.ri].len && c.ri < c.route.length - 1) {
      c.s -= c.route[c.ri].len;
      c.ri++;
    }
    for (let i = c.held.length - 1; i >= 0; i--) {
      if (c.odo - c.held[i].at > c.len + 0.03) {
        if (c.held[i].node.token === c) c.held[i].node.token = null;
        c.held.splice(i, 1);
      }
    }
    c.still = c.v < 0.02 ? c.still + dt : 0;
    this.pose(c);
  }

  /** May this aircraft be pushed back now? The lane behind it must be clear. */
  private pushClear(c: Craft): boolean {
    const s = c.stand!;
    const n = s.spur.from;
    if (n.token && n.token !== c) return false;
    let need = c.len + 0.32;
    let e: FEdge | undefined = s.lane;
    while (e && need > 0) {
      for (const o of e.occ) if (o.ac !== c && o.hi > e.len - need) return false;
      need -= e.len;
      if (e.from.token && e.from.token !== c && need > -0.1) return false;
      e = e.from.ins[0];
    }
    for (const o of n.outs) if (o !== s.spur) for (const q of o.occ) if (q.ac !== c && q.lo < 0.12) return false;
    return true;
  }

  protected tick(dt: number) {
    const L = this.level;
    // ---- arrivals
    this.arrT -= dt;
    if (this.arrT <= 0 && L.arr > 0) {
      this.arrT = (60 / (L.arr * this.demand('arr') * this.arrMul)) * (0.6 + this.rand() * 0.8);
      const f = this.gen.next();
      const open = [0, 2].filter((i) => this.rw[i] === 'A' || this.rw[i] === 'M');
      const can = f.cargo ? open.filter((i) => i === 2) : open;
      // the runway that has been free longest, favouring one used for arrivals only
      const pick = can
        .map((i) => ({ i, w: this.t - this.lastArr[i] - (this.rw[i] === 'M' ? this.spacing(i) : 9) }))
        .filter((q) => q.w >= 0)
        .sort((a, b) => b.w - a.w)[0];
      if (pick) this.inbound(f, pick.i);
      else this.arrT = 1.5;
    }
    for (let i = this.closed.length - 1; i >= 0; i--) {
      if (this.t >= this.closed[i].until) {
        this.alert(`${RW_NAME[this.closed[i].rw]}重開`, 'good');
        this.closed.splice(i, 1);
      }
    }
    this.occupy();
    for (const c of this.craft) this.move(c, dt);
    this.runways();
    this.craft = this.craft.filter((c) => !c.gone);
    this.mind(dt);
  }

  /** Arrivals on a shared runway are spaced out when departures are waiting for a gap. */
  private spacing(i: number): number {
    const q = this.craft.filter((c) => c.queued && c.rw === i).length;
    return q >= 2 ? 30 : q ? 21 : 14;
  }

  private inbound(f: Flight, rw: number, far = FAR) {
    const c = this.make(f, true);
    c.rw = rw;
    c.path = new Poly([W(far, RWV[rw]), W(3.3, RWV[rw])]);
    c.v = 1.15;
    c.alt = 1;
    this.lastArr[rw] = this.t;
    this.pose(c);
  }

  private move(c: Craft, dt: number) {
    c.age += dt;
    switch (c.st) {
      case 'appr': {
        c.s += c.v * dt;
        const u = c.path!.at(c.s).x;
        c.alt = clamp((RW0 - u) / 5, 0, 1);
        if (u > RW0 - 1.7 && c.exit < 0) {
          // committed to land or not: runway clear, and a way off it free?
          const o = this.busy[c.rw];
          const free = FIELD.exits
            .map((x, k) => ({ x, k }))
            .filter(({ x, k }) => x.rw === c.rw && x.cargo === c.f.cargo && !this.craft.some((q) => q !== c && q.exit === k))
            .sort((p, q) => (c.f.cat === 'M' ? p.x.u - q.x.u : q.x.u - p.x.u));
          if (this.role(c.rw) === 'X' || (o && o !== c) || !free.length) {
            this.around(c, this.role(c.rw) === 'X' ? '跑道關閉' : o ? '跑道未清空' : '出口塞滿');
            return;
          }
          c.exit = free[0].k;
          this.busy[c.rw] = c;
        }
        if (u >= RW0 + 0.15) {
          c.st = 'land';
          c.alt = 0;
          this.flights++;
        }
        this.pose(c);
        break;
      }
      case 'land': {
        const x = FIELD.exits[c.exit];
        const left = x.u - c.path!.at(c.s).x;
        c.v = Math.max(0.5, Math.min(c.v, Math.sqrt(0.25 + 2 * 0.2 * Math.max(0, left))));
        c.s += c.v * dt;
        if (left <= c.v * dt) {
          c.path = null;
          c.route = [x.edge];
          c.ri = 0;
          c.s = 0.01;
          c.st = 'taxi';
          c.age = 0;
          if (c.stand) {
            const r = this.plan(x.edge, x.edge.to, c.stand.spur.to);
            if (r) c.route.push(...r);
            else {
              c.stand.ac = null;
              c.stand = null;
            }
          }
        }
        this.pose(c);
        break;
      }
      case 'around': {
        c.s += 1.2 * dt;
        c.alt = Math.min(1, c.alt + 0.3 * dt);
        this.pose(c);
        if (c.s >= c.path!.len) {
          c.gone = true;
          const f = c.f;
          const rw = c.rw;
          this.at(this.t + 20 + this.rand() * 15, () => this.inbound(f, rw));
        }
        break;
      }
      case 'taxi': {
        if (c.arr) {
          const over = c.age - (c.f.cargo ? 50 : 38);
          if (over > 0) this.pen.delay += c.f.pax * 0.008 * dt * (c.sos ? 2.5 : 1);
          // off the runway once the tail is clear of it
          if (c.exit >= 0) {
            const x = FIELD.exits[c.exit];
            if (this.busy[c.rw] === c && (c.ri > 0 || c.s > c.len + 0.12)) this.busy[c.rw] = null;
            if (c.route[0] === x.edge && c.ri > 0 && c.odo > x.edge.len + c.len) c.exit = -1;
          }
        } else {
          this.pen.fuel += (c.f.cat === 'S' ? 2.6 : c.f.cat === 'H' ? 1.8 : 1) * dt;
        }
        this.drive(c, dt);
        const last = c.ri === c.route.length - 1 && c.route[c.ri].len - c.s < 0.012;
        if (last && c.arr && c.stand && c.route[c.ri] === c.stand.spur) {
          for (const h of c.held) if (h.node.token === c) h.node.token = null;
          const g = FIELD.groups.find((q) => q.id === c.stand!.group)!;
          const n = Math.round(c.f.pax * (g.remote ? 0.9 : 1) * (c.sos ? 1.5 : 1));
          this.carried += n;
          this.fx.push({ x: c.x, y: c.y, text: c.f.cargo ? '貨機 ✓' : `+${n}`, color: '#7ff1d0', t: 0 });
          if (c.sos) this.alert(`${c.f.code} 病人已送院`, 'good');
          this.park(c, c.stand);
        } else if (last && !c.arr && !c.queued) {
          c.queued = true;
          c.qt = this.t;
        }
        break;
      }
      case 'stand':
        if (!c.ready) {
          if (!this.apronShut) c.turn += dt;
          if (c.turn >= c.need) this.outbound(c);
        } else {
          if (c.age > 28 && !this.apronShut) this.pen.delay += c.f.pax * 0.005 * dt;
          if (c.order >= 0 && !this.apronShut && this.pushClear(c)) {
            c.st = 'push';
            c.stand!.spur.from.token = c;
            this.sfx.push('snap');
          }
        }
        break;
      case 'push': {
        this.pen.fuel += dt;
        c.v = 0.15;
        c.s -= 0.15 * dt;
        if (c.s <= 0) {
          const s = c.stand!;
          const r = this.plan(s.lane, s.spur.from, FIELD.entries[c.order].node);
          c.route = [c.route[0], s.lane, ...(r || [])];
          c.ri = 1;
          if (c.route[0] === s.lane) c.ri = 0;
          c.s = s.lane.len;
          c.st = 'taxi';
          c.v = 0;
          c.odo = 0;
          c.held = [{ node: s.spur.from, at: 0 }];
          s.ac = null;
          c.stand = null;
        }
        this.pose(c);
        break;
      }
      case 'line': {
        const hold = 0.95;
        c.v = c.s < hold ? 0.34 : Math.min(1.5, c.v + 0.24 * dt);
        c.s += c.v * dt;
        const u = c.path!.at(c.s).x;
        c.alt = clamp((u - 0.9) / 4, 0, 1);
        if (this.busy[c.rw] === c && u > 0.7) {
          this.busy[c.rw] = null;
          this.carried += c.f.pax;
          this.flights++;
          this.fx.push({ x: c.x, y: c.y, text: c.f.cargo ? '貨機 ✓' : `+${c.f.pax}`, color: '#ffc98a', t: 0 });
        }
        this.pose(c);
        if (c.s >= c.path!.len) c.gone = true;
        break;
      }
    }
  }

  private around(c: Craft, why: string) {
    c.st = 'around';
    if (c.stand && c.stand.ac === c) c.stand.ac = null;
    c.stand = null;
    c.path = new Poly([...c.path!.pts.slice(0, 1), W(3.3, RWV[c.rw]), W(8, RWV[c.rw])]);
    this.arounds++;
    this.why[why] = (this.why[why] || 0) + 1;
    this.pen.incident += c.f.pax * 0.6;
    this.alert(`${c.f.code} 復飛：${why}`, 'warn');
  }

  /** Line up and take off: first in the queue goes as soon as the runway and the approach allow. */
  private runways() {
    for (let i = 1; i < 3; i++) {
      if (this.busy[i] || this.role(i) === 'X' || this.role(i) === 'A') continue;
      const q = this.craft.filter((c) => c.queued && c.rw === i && c.st === 'taxi').sort((a, b) => a.qt - b.qt)[0];
      if (!q) continue;
      const heavy = q.f.cat !== 'M';
      if (this.t - this.lastDep[i] < (this.heavyDep[i] && !heavy ? 9 : 6.8)) continue;
      // an arrival that would cross the threshold before this one is off the ground
      if (this.craft.some((c) => c.st === 'appr' && c.rw === i && (RW0 - c.path!.at(c.s).x) / c.v < 11)) continue;
      const e = FIELD.entries[q.order];
      for (const h of q.held) if (h.node.token === q) h.node.token = null;
      q.held = [];
      q.route = [];
      q.path = e.poly;
      q.s = 0;
      q.v = 0.2;
      q.st = 'line';
      this.busy[i] = q;
      this.lastDep[i] = this.t;
      this.heavyDep[i] = heavy;
      this.sfx.push('ping');
    }
  }

  private mind(dt: number) {
    const wait = this.craft.filter((c) => c.arr && c.st === 'taxi' && !c.stand).length;
    const slow = this.craft.filter((c) => c.arr && c.st === 'taxi' && c.age > 38).length;
    const late = this.craft.filter((c) => c.ready && c.st === 'stand' && c.age > 28).length;
    const q = this.craft.filter((c) => c.st === 'taxi' && c.still > 15).length;
    const stuck = this.craft.filter((c) => c.stuck).length;
    const sos = this.craft.filter((c) => c.sos && c.st !== 'stand').length;
    this.feel(
      dt, 100 - wait * 7 - slow * 9 - late * 7 - q * 6 - stuck * 10 - sos * 12 - (this.apronShut ? 15 : 0),
      sos ? '機上有病人，等緊泊位' : stuck ? '有航機壞喺滑行道' : this.apronShut ? '閃電警告，停機坪暫停作業' : slow ? '落咗地都冇閘口，乘客唔耐煩'
        : q > 2 ? '滑行道大塞機' : late > 1 ? '上晒客都未推出，乘客等得悶' : wait ? '有航機等緊停機位' : '航班準時，乘客滿意',
    );
  }
}
