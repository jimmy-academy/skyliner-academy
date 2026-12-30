// Operations simulation: trains on the track graph with ATP (automatic
// braking behind trains, red signals, junction locking), passengers,
// incidents and the player's commands. DOM-free and deterministic.

import { NET, Edge, Node, Station, Line, Signal, Points, TRAIN_LEN, useNet, NetId } from './network';
import { rng } from './geom';

export interface Trav {
  e: Edge;
  d: 1 | -1;
}

/** 'npc': a vehicle of another route sharing the track; it runs by itself and cannot be controlled */
export type Mission = 'service' | 'rescue' | 'turnback' | 'depot' | 'clear' | 'npc';
export type TState = 'run' | 'dwell' | 'clearing' | 'cleared' | 'pause' | 'parked';

export interface Car {
  x: number;
  y: number;
  a: number;
}

export interface Train {
  id: number;
  code: string;
  line: Line;
  /** the line whose passengers and stopping pattern it is working (normally its own) */
  serve: Line;
  route: Trav[];
  ri: number;
  hs: number;
  ti: number;
  ts: number;
  claim: number;
  v: number;
  load: number;
  cap: number;
  mission: Mission;
  state: TState;
  empty: boolean;
  goalSt: string | null;
  goalDir: Dir;
  /** where to run empty once the passengers are off (drag-back order) */
  thenSt: string | null;
  /** stays in service after an empty run instead of returning to the depot */
  keep: boolean;
  autoDepot: boolean;
  oneTrip: boolean;
  rescueEdge: Edge | null;
  shortWork: boolean;
  wrong: boolean;
  served: Edge | null;
  dwellEdge: Edge | null;
  dwellT: number;
  turn: boolean;
  pauseT: number;
  clearT: number;
  fault: 0 | 1 | 2;
  alarm: 0 | 1 | 2;
  alarmT: number;
  blockedT: number;
  reason: string;
  tokens: Set<Node>;
  blocks: Set<string>;
  ptsDone: Set<string>;
  throatDone: boolean;
  altDone: Edge | null;
  /** seconds it has been standing still outside a station stop */
  held: number;
  cars: Car[];
  x: number;
  y: number;
  hx: number;
  hy: number;
  ha: number;
  gone: boolean;
  misrouted: boolean;
}

export interface DepotTrain {
  code: string;
  line: Line;
  readyAt: number;
  out: boolean;
  slot: number;
}

export interface Feat {
  dispatch?: boolean;
  rescue?: string[] | '*';
  signals?: string[];
  withdraw?: boolean;
  turnback?: boolean;
  points?: boolean | string[];
  /** a running train may be dragged back to a station behind it: it detrains, reverses and runs there empty */
  control?: boolean;
  depotLocked?: boolean;
  /** race day: the Racecourse station is open */
  race?: boolean;
}

export interface Hint {
  kind: 'drag' | 'tap';
  from?: { x: number; y: number };
  to: { x: number; y: number };
}

export interface LevelDef {
  id: string;
  /** which network the level is played on (default: Airport Express + Tung Chung Line) */
  net?: NetId;
  num: number;
  special?: string;
  title: string;
  brief: string;
  dur: number;
  run: { A: number; T: number };
  depot: { A: number; T: number };
  posA?: string[];
  posT?: string[];
  /** how busy the other routes sharing the track are (1 = normal, 0 = none) */
  npc?: number;
  /** a spare train of this line starts the shift stabled in the Tsing Yi centre siding */
  parked?: Line;
  feat: Feat;
  demand: (t: number) => number;
  /** clock time at the start and end of the shift, in hours (the end may run past 24) */
  clock: [number, number];
  prio?: number;
  stars: [number, number, number];
  script: (s: Sim) => void;
  hint?: (s: Sim) => Hint | null;
}

export interface Zone {
  kind: 'dispatch' | 'rescue' | 'clear' | 'depot' | 'turnback' | 'single' | 'reverse' | 'reroute';
  x: number;
  y: number;
  label: string;
  exec: () => void;
  route?: Trav[] | null;
  /** one of many similar targets: drawn small and unlabelled until the player hovers it */
  minor?: boolean;
  /** station and direction this zone refers to, where relevant */
  st?: string;
  dir?: Dir;
  /** works out the route for the preview, when the player hovers this target */
  preview?: () => Trav[] | null;
}

export interface TapTarget {
  kind: 'signal' | 'alarm' | 'psd' | 'points';
  x: number;
  y: number;
  exec: () => void;
}

interface Block {
  cap: number;
  dirEx: boolean;
  holders: Map<Train, number>;
  queue: { tr: Train; at: number; ready: boolean }[];
}

interface PlanOpts {
  line: Line;
  wrong?: Set<Edge> | null;
  ignoreClosed?: boolean;
  ban?: Edge | null;
  dyn?: Train | null;
  /** a platform track to steer clear of when another serves the same station */
  avoid?: Edge | null;
  /** an empty, non-stop train: free to use the other line's tracks (the express tracks past stations) */
  express?: boolean;
}

export interface Fx {
  x: number;
  y: number;
  text: string;
  color: string;
  t: number;
}

const BR = 0.13; // service braking (km/s²)
const ACC = 0.075;
const GAP = 0.13; // stopping gap behind another train
/** One simulation unit is ten passengers; everything shown to the player is multiplied by this. */
export const PAX = 10;
/** 0 = towards Hong Kong, 1 = away from Hong Kong (towards the airport / Tung Chung). */
export type Dir = 0 | 1;
/** A Disneyland Resort Line shuttle carries about 1,000. */
export const DRL_CAP = 100;
/** Passing loop on the Disneyland Resort Line: half-length along the track, and half the gap between its two tracks. */
export const DRL_LOOP = 0.5;
export const DRL_GAUGE = 0.07;
/** Cost of keeping one train out on the line, in simulation units (×10 passengers) per second. */
export const RUN_COST = 0.15;
/** Comfortable limit of one platform (one line, one direction), in simulation units. */
export const platCap = (st: Station, line: Line) => NET.info.line[line].platCap * (st.term ? 2 : 1) * (st.big || 1);
const dirOf = (heading: number): Dir => (heading > 0 ? 1 : 0);
const CAR_GAP = 0.02;
/** length of a train and how many cars it is drawn with, on the network in play */
const trainLen = () => NET.info.trainLen ?? TRAIN_LEN;
const carCount = () => NET.info.cars ?? 4;

export class Sim {
  level: LevelDef;
  t = 0;
  dur: number;
  done = false;
  delivered = 0;
  penalty = 0;
  misroutes = 0;
  trains: Train[] = [];
  depot: DepotTrain[] = [];
  crowd: Record<string, Record<Line, [number, number]>> = {};
  over: Record<string, Record<Line, [boolean, boolean]>> = {};
  psd: Record<string, { state: 'fault' | 'repair'; t: number }> = {};
  suspended = new Set<string>();
  rateMul: Record<string, number> = {};
  blockMap = new Map<string, Block>();
  feat: Feat;
  wind = false;
  /** hour of the day, 0–24, advancing with the shift */
  get hour(): number {
    const [a, b] = this.level.clock;
    return (a + ((b - a) * Math.min(this.t, this.dur)) / this.dur) % 24;
  }

  get clockText(): string {
    const h = this.hour;
    const hh = Math.floor(h);
    const mm = Math.floor((h - hh) * 60);
    return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
  }

  /**
   * How demand looks at this hour: overall volume, how much busier the residential ends or
   * the city end are, the lean towards or away from Hong Kong, and the Disneyland flows.
   */
  tod() {
    const h = this.hour;
    const pts: [number, number][] = [
      [0, 0.4], [1, 0.25], [5, 0.25], [6, 0.5], [7, 1.0], [8, 1.3], [9, 1.15], [10, 0.85], [12, 0.8], [13, 0.9],
      [16, 0.9], [17, 1.15], [18, 1.35], [19, 1.2], [20, 0.95], [22, 0.8], [23, 0.6], [24, 0.4],
    ];
    let vol = pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (h <= pts[i][0]) {
        vol = pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (h - pts[i - 1][0])) / (pts[i][0] - pts[i - 1][0]);
        break;
      }
    }
    const bell = (c: number, w: number) => Math.max(0, 1 - Math.abs(h - c) / w);
    const am = bell(8, 2); // morning peak: into the city
    const pm = bell(18.25, 2.25); // evening peak: back out
    return {
      vol,
      home: 1 + 0.4 * am - 0.25 * pm, // Tung Chung, Tsing Yi, Lai King, Nam Cheong, Olympic, Sunny Bay
      city: 1 - 0.3 * am + 0.45 * pm, // Hong Kong, Kowloon
      lean: 0.2 * am - 0.2 * pm, // shift of each station's share heading for Hong Kong
      toPark: 0.25 + 0.5 * bell(10, 2), // share of Tung Chung Line passengers at Sunny Bay bound for Disneyland
      fromPark: 0.6 + 3 * bell(21.25, 1.75) + 0.8 * bell(17, 2), // people leaving the park
    };
  }

  disneyAM = false;
  /** Disneyland Resort Line: one automatic shuttle between Sunny Bay and Disneyland Resort. */
  drl = {
    waitSun: 0, waitDis: 0,
    /** two shuttles work the single track at once, passing at the loop half-way, as in service */
    units: [0, 1].map((i) => ({
      c: 0, dir: (i ? -1 : 1) as 1 | -1, v: 0, dwell: 4, load: 0,
      cars: [0, 1, 2, 3].map(() => ({ x: 0, y: 0, a: 0 })),
    })),
    surges: [] as { rate: number; until: number }[],
    incoming: [] as { at: number; lead: number }[],
  };
  closures = new Set<string>();
  alertMsg: { id: number; text: string; tone: 'info' | 'warn' | 'good' } | null = null;
  sfx: string[] = [];
  fx: Fx[] = [];
  incoming: { st: string; line: Line; dir: Dir; at: number; lead: number }[] = [];
  pen = { over: 0, prio: 0, incident: 0, misroute: 0, cost: 0 };
  /** how passengers feel about the service right now: 0 (furious) – 100 (delighted), and why */
  mood = { value: 100, text: '班次暢順，乘客滿意' };
  hint: Hint | null = null;
  hintDone = 0;
  rand: () => number;
  private events: { t: number; fn: () => void }[] = [];
  private surges: { st: string; line: Line; dir: Dir; rate: number; until: number }[] = [];
  private pending: { dt: DepotTrain; exit: 'E' | 'W'; mission: Mission; st: string | null; dir: Dir; keep: boolean; serve: Line }[] = [];
  private nextId = 1;
  /** seconds until each flow of other routes' vehicles sends its next one */
  private npcT: number[] = [];
  private seq = { A: 101, T: 201 };
  private alertId = 1;
  private overAlertAt: Record<string, number> = {};
  private hintT = 0;

  constructor(level: LevelDef) {
    useNet(level.net || 'tcl');
    if (NET.drl) {
      this.drl.units[0].c = NET.drl.sun;
      this.drl.units[1].c = NET.drl.dis;
    }
    this.level = level;
    this.dur = level.dur;
    this.feat = level.feat;
    this.rand = rng(level.num * 7919 + 17);
    // reset network state
    for (const e of NET.edges) {
      e.closed = false;
      e.occ = [];
      e.blocks = e.baseBlocks.slice();
      e.slow = e.kind === 'X' || e.kind === 'D' ? 0.62 : e.term ? 0.6 : 1;
      if (e.signal) e.signal.red = false;
    }
    for (const n of NET.nodes) n.token = null;
    for (const p of NET.points) p.set = p.def;
    for (const e of NET.edges) for (const b of e.blocks) this.block(b);
    for (const s of NET.stations) {
      this.crowd[s.id] = { A: [0, 0], T: [0, 0] };
      this.over[s.id] = { A: [false, false], T: [false, false] };
      this.rateMul[s.id] = 1;
    }
    // a station that opens only for events stays shut unless the level says otherwise
    for (const id of NET.info.eventOnly) {
      if (level.feat.race) continue;
      this.suspended.add(id);
      this.rateMul[id] = 0;
    }
    for (let i = 0; i < level.depot.A; i++) this.depot.push(this.newDepot('A'));
    for (let i = 0; i < level.depot.T; i++) this.depot.push(this.newDepot('T'));
    level.script(this);
    this.events.sort((a, b) => a.t - b.t);
    this.placeFleet('A', level.run.A, level.posA || NET.info.line.A.pos);
    this.placeFleet('T', level.run.T, level.posT || NET.info.line.T.pos);
    if (level.parked && NET.info.spare) {
      const sid = NET.E(NET.info.spare);
      const tr = this.mkTrain(level.parked, this.newCode(level.parked), [{ e: sid, d: 1 }], sid.len - 0.04);
      tr.state = 'parked';
      tr.empty = true;
    }
    // seed a little crowd so stations are alive from the first second
    for (const s of NET.stations) {
      if (this.suspended.has(s.id)) continue;
      for (const ln of ['A', 'T'] as const) {
        const n = s.rate[ln] * 22 * level.demand(0) * this.tod().vol;
        this.crowd[s.id][ln] = [n * s.up[ln], n * (1 - s.up[ln])];
      }
    }
    this.rebuildOcc();
    for (const tr of this.trains) this.pose(tr);
  }

  // ------------------------------------------------------------ scripting

  at(t: number, fn: () => void) {
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, { t, fn });
  }

  /** Announce a crowd wave `lead` seconds ahead, then let it arrive. */
  wave(st: string, line: Line, dir: Dir, amount: number, dur: number, lead: number, text: string) {
    this.incoming.push({ st, line, dir, at: this.t + lead, lead });
    this.alert(text, 'warn');
    this.at(this.t + lead, () => this.surge(st, line, dir, amount, dur));
  }

  alert(text: string, tone: 'info' | 'warn' | 'good' = 'info') {
    this.alertMsg = { id: this.alertId++, text, tone };
    this.sfx.push(tone === 'warn' ? 'alert' : tone === 'good' ? 'good' : 'ping');
  }

  /** A crowd leaving Disneyland: it reaches Sunny Bay only as fast as the shuttle can carry it. */
  disneyWave(amount: number, dur: number, lead: number, text: string) {
    this.drl.incoming.push({ at: this.t + lead, lead });
    this.alert(text, 'warn');
    this.at(this.t + lead, () => this.drl.surges.push({ rate: amount / dur, until: this.t + dur }));
  }

  private stepDRL(dt: number) {
    const D = this.drl;
    const L = NET.drl;
    if (!L) return;
    D.waitDis += 0.1 * this.level.demand(this.t) * this.tod().fromPark * dt;
    for (let i = D.surges.length - 1; i >= 0; i--) {
      D.waitDis += D.surges[i].rate * dt;
      if (this.t >= D.surges[i].until) D.surges.splice(i, 1);
    }
    while (D.incoming.length && D.incoming[0].at <= this.t) D.incoming.shift();
    const mid = (L.sun + L.dis) / 2;
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    for (const S of D.units) {
      if (S.dwell > 0) {
        S.dwell -= dt;
        S.v = 0;
      } else {
        const target = S.dir > 0 ? L.dis : L.sun;
        const dist = Math.abs(target - S.c);
        S.v = Math.max(0.02, Math.min(0.26, Math.sqrt(2 * 0.08 * dist), S.v + 0.06 * dt));
        if (dist <= S.v * dt + 0.003) {
          S.c = target;
          S.v = 0;
          S.dwell = 5;
          if (S.dir > 0) {
            // arrived at Disneyland Resort
            this.delivered += S.load;
            if (S.load >= 8) {
              const p = L.poly.at(L.dis);
              this.fx.push({ x: p.x, y: p.y, text: `+${Math.round(S.load) * PAX}`, color: '#ff9cc8', t: 0 });
            }
            S.load = Math.min(D.waitDis, DRL_CAP);
            D.waitDis -= S.load;
          } else {
            // arrived at Sunny Bay: everyone changes to the Tung Chung Line, mostly for the city
            const c = this.crowd[L.at].T;
            c[0] += S.load * 0.8;
            c[1] += S.load * 0.2;
            S.load = Math.min(D.waitSun, DRL_CAP);
            D.waitSun -= S.load;
          }
          S.dir = -S.dir as 1 | -1;
        } else S.c += Math.sign(target - S.c) * S.v * dt;
      }
      // keep left through the passing loop half-way along
      const w = Math.max(0, 1 - Math.abs(S.c - mid) / DRL_LOOP);
      const lat = S.dir * DRL_GAUGE * w * w * (3 - 2 * w);
      for (let k = 0; k < 4; k++) {
        const c0 = S.c + (k - 2) * 0.082 + 0.006;
        const p0 = L.poly.off(c0, lat);
        const p1 = L.poly.off(c0 + 0.07, lat);
        a.x = p0.x; a.y = p0.y; b.x = p1.x; b.y = p1.y;
        S.cars[k].x = (a.x + b.x) / 2;
        S.cars[k].y = (a.y + b.y) / 2;
        S.cars[k].a = Math.atan2(b.y - a.y, b.x - a.x);
      }
    }
  }

  surge(st: string, line: Line, dir: Dir, amount: number, dur: number) {
    this.surges.push({ st, line, dir, rate: amount / dur, until: this.t + dur });
  }

  setWind(on: boolean) {
    this.wind = on;
    this.block('WIND_DN');
    this.block('WIND_UP');
    const dn = NET.sets.windDN || [];
    const up = NET.sets.windUP || [];
    for (const e of dn) this.toggleBlock(e, 'WIND_DN', on);
    for (const e of up) this.toggleBlock(e, 'WIND_UP', on);
    for (const e of [...dn, ...up]) if (e.kind === 'S') e.slow = on ? 0.38 : 1;
  }

  setClosed(which: string, closed: boolean) {
    if (closed) this.closures.add(which);
    else this.closures.delete(which);
    for (const e of NET.sets[which]) e.closed = closed;
    if (!closed) for (const tr of this.trains) tr.shortWork = false;
  }

  get bridgeShut() {
    const pair = NET.info.shut;
    return !!pair && this.closures.has(pair[0]) && this.closures.has(pair[1]);
  }

  private toggleBlock(e: Edge, b: string, on: boolean) {
    const i = e.blocks.indexOf(b);
    if (on && i < 0) e.blocks.push(b);
    if (!on && i >= 0) e.blocks.splice(i, 1);
  }

  private block(name: string): Block {
    let b = this.blockMap.get(name);
    if (!b) {
      const sl = name.startsWith('SL_');
      b = { cap: sl ? Infinity : 1, dirEx: sl, holders: new Map(), queue: [] };
      this.blockMap.set(name, b);
    }
    return b;
  }

  // ------------------------------------------------------------ incidents

  private pickTrain(line: Line | null, ok: (t: Train) => boolean): Train | null {
    const c = this.trains.filter(
      (t) => t.mission === 'service' && !t.fault && !t.alarm && !t.gone && (!line || t.line === line) && ok(t),
    );
    return c.length ? c[Math.floor(this.rand() * c.length)] : null;
  }

  faultRandom(line: Line | null = null) {
    const tr = this.pickTrain(line, (t) => {
      const e = t.route[t.ri].e;
      return !e.term && e.blocks.length === 0 && this.nextPlatforms(t).length > 0;
    });
    if (!tr) return;
    tr.fault = 1;
    this.alert(`${tr.code} 列車故障 — 拖到下一站清客`, 'warn');
  }

  alarmRandom() {
    const tr = this.pickTrain(null, (t) => !t.route[t.ri].e.term && t.load > 10);
    if (!tr) return;
    tr.alarm = 1;
    this.alert(`${tr.code} 乘客緊急掣 — 點擊處理`, 'warn');
  }

  psdFault(st: string) {
    if (this.psd[st]) return;
    this.psd[st] = { state: 'fault', t: 0 };
    this.alert(`${NET.st(st).name}站月台幕門故障 — 點擊搶修`, 'warn');
  }

  // ------------------------------------------------------------ fleet

  private newDepot(line: Line): DepotTrain {
    return { code: this.newCode(line), line, readyAt: 0, out: false, slot: this.freeSlot(line) };
  }

  private freeSlot(line: Line): number {
    const used = new Set(this.depot.filter((d) => d.line === line).map((d) => d.slot));
    let i = 0;
    while (used.has(i)) i++;
    return i;
  }

  slotPos(dt: DepotTrain) {
    const sl = NET.slots[dt.line];
    return sl[dt.slot % sl.length];
  }

  private placeFleet(line: Line, n: number, pos: string[]) {
    for (let i = 0; i < n; i++) {
      let name = pos[Math.floor((i * pos.length) / n)];
      let d: 1 | -1 = 1;
      if (name.endsWith('-')) {
        d = -1;
        name = name.slice(0, -1);
      }
      const e = NET.E(name);
      const tr = this.mkTrain(line, this.newCode(line), [{ e, d }], e.term ? trainLen() + 0.05 : e.len - 0.04);
      if (e.term) tr.served = e;
      tr.load = Math.round(NET.info.line[line].cap * (0.15 + this.rand() * 0.2));
      this.planService(tr);
    }
  }

  private newCode(line: Line): string {
    return `${NET.info.line[line].code}${this.seq[line]++}`;
  }

  private mkTrain(line: Line, code: string, route: Trav[], hs: number): Train {
    const tr: Train = {
      id: this.nextId++, code, line, serve: line, route, ri: route.length - 1, hs, ti: 0, ts: 0, claim: route.length - 1,
      v: 0, load: 0, cap: NET.info.line[line].cap, mission: 'service', state: 'run', empty: false, goalSt: null, goalDir: 0, thenSt: null, keep: false,
      autoDepot: false, oneTrip: false, rescueEdge: null, shortWork: false, wrong: false, served: null,
      dwellEdge: null, dwellT: 0, turn: false, pauseT: 0, clearT: 0, fault: 0, alarm: 0, alarmT: 0,
      blockedT: 0, reason: '', tokens: new Set(), blocks: new Set(), ptsDone: new Set(), throatDone: false, altDone: null, held: 0,
      cars: [], x: 0, y: 0, hx: 0, hy: 0, ha: 0, gone: false, misrouted: false,
    };
    for (let i = 0; i < carCount(); i++) tr.cars.push({ x: 0, y: 0, a: 0 });
    this.tail(tr);
    for (let i = tr.ti; i <= tr.ri; i++) {
      for (const b of route[i].e.blocks) {
        this.block(b).holders.set(tr, route[i].e.sense * route[i].d);
        tr.blocks.add(b);
      }
    }
    this.trains.push(tr);
    return tr;
  }

  // ------------------------------------------------------------ planning

  plan(start: Trav, goal: (e: Edge) => boolean, o: PlanOpts): Trav[] | null {
    if (goal(start.e)) return [start];
    const N = NET.edges.length * 2;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const done = new Uint8Array(N);
    const key = (e: Edge, d: number) => e.id * 2 + (d > 0 ? 1 : 0);
    const s0 = key(start.e, start.d);
    dist[s0] = 0;
    for (;;) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < N; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
      if (u < 0) return null;
      done[u] = 1;
      const e = NET.edges[u >> 1];
      const d = u & 1 ? 1 : -1;
      if (u !== s0 && goal(e)) {
        const out: Trav[] = [];
        for (let c = u; c >= 0; c = prev[c]) out.push({ e: NET.edges[c >> 1], d: c & 1 ? 1 : -1 });
        return out.reverse();
      }
      const nd = d > 0 ? e.to : e.from;
      const ex = d > 0 ? e.t1.x : -e.t0.x;
      const ey = d > 0 ? e.t1.y : -e.t0.y;
      for (const x of nd.edges) {
        if (x === e || x === o.ban) continue;
        if (x.closed && !o.ignoreClosed) continue;
        for (const dx of [1, -1] as const) {
          if ((dx > 0 ? x.from : x.to) !== nd) continue;
          if (dx < 0 && !(x.bidir || (o.wrong && o.wrong.has(x)))) continue;
          const ix = dx > 0 ? x.t0.x : -x.t1.x;
          const iy = dx > 0 ? x.t0.y : -x.t1.y;
          if (ex * ix + ey * iy < 0.5) continue;
          let c = x.len;
          if (!o.express && ((x.kind === 'A' && o.line === 'T') || (x.kind === 'T' && o.line === 'A'))) c *= 4;
          if (x.siding) c *= 6;
          if (x.term) {
            c += NET.info.termCost(x, o.line);
            if (o.dyn) for (const b of x.blocks) for (const h of this.block(b).holders.keys()) if (h !== o.dyn) c += 2.5;
          }
          if (x === o.avoid) c += 2.5;
          const v = key(x, dx);
          if (dist[u] + c < dist[v]) {
            dist[v] = dist[u] + c;
            prev[v] = u;
          }
        }
      }
    }
  }

  private cur(tr: Train): Trav {
    return tr.route[tr.ri];
  }

  private heading(tr: Train): number {
    const c = this.cur(tr);
    return c.e.sense * c.d;
  }

  private setRoute(tr: Train, p: Trav[], from = tr.ri) {
    tr.route = tr.route.slice(0, from + 1).concat(p.slice(1));
    tr.claim = Math.min(tr.claim, Math.max(from, tr.ri));
    tr.throatDone = false;
    this.release(tr);
  }

  private serviceGoals(tr: Train, heading: number): string[] {
    return NET.info.ends(tr.serve, heading);
  }

  private planService(tr: Train) {
    const cur = this.cur(tr);
    const hd = this.heading(tr);
    if (tr.shortWork && this.bridgeShut && hd * NET.info.shutDir > 0) {
      const near = NET.info.shutSiding;
      const p = this.plan(cur, (e) => e.siding && (!near || e.name === near), { line: tr.serve, ignoreClosed: true });
      if (p) {
        tr.mission = 'turnback';
        this.setRoute(tr, p);
        return;
      }
    }
    tr.mission = 'service';
    if (NET.info.loop) {
      // circular working: run on to the next station where the route number changes
      const turn = NET.info.loop;
      const p = this.plan(cur, (e) => e !== cur.e && !!e.station && turn.includes(e.station.id), { line: tr.serve, ignoreClosed: true });
      if (p) this.setRoute(tr, p);
      return;
    }
    for (const g of this.serviceGoals(tr, hd)) {
      const p = this.plan(cur, (e) => e.term && e.station!.id === g, { line: tr.serve, ignoreClosed: true });
      if (p) {
        this.setRoute(tr, p);
        return;
      }
    }
  }

  /**
   * First leg towards a goal: straight there if possible, otherwise to whichever
   * reversing point (turnback siding or terminus) gives the shortest trip overall.
   */
  private routeVia(cur: Trav, goal: (e: Edge) => boolean, o: PlanOpts): Trav[] | null {
    const legs = this.routeLegs(cur, goal, o);
    return legs ? legs[0] : null;
  }

  /**
   * The way to a goal: [first leg, second leg]. The second leg is null when the goal can be
   * reached without turning round; otherwise the first leg ends at whichever turnback siding
   * or terminus gives the shortest trip overall, and the second runs back from there.
   */
  private routeLegs(cur: Trav, goal: (e: Edge) => boolean, o: PlanOpts): [Trav[], Trav[] | null] | null {
    const direct = this.plan(cur, goal, o);
    if (direct) return [direct, null];
    let best: [Trav[], Trav[]] | null = null;
    let bl = Infinity;
    const len = (p: Trav[]) => p.reduce((a, q) => a + q.e.len, 0);
    // every place a train can reverse: each turnback siding that is free, and each terminus
    const via: ((e: Edge) => boolean)[] = [];
    for (const e of NET.edges) {
      if (e.siding && !e.occ.some((q) => (q.train as Train).state === 'parked')) via.push((x) => x === e);
    }
    for (const st of NET.stations) if (st.term) via.push((x) => x.term && x.station === st);
    for (const g of via) {
      const p1 = this.plan(cur, g, o);
      if (!p1 || p1.length < 2) continue;
      const last = p1[p1.length - 1];
      const p2 = this.plan({ e: last.e, d: -last.d as 1 | -1 }, goal, o);
      if (!p2) continue;
      const tot = len(p1) + len(p2);
      if (tot < bl) {
        bl = tot;
        best = [p1, p2];
      }
    }
    return best;
  }

  /**
   * For the drag preview: the whole way a train would take to a station once it has reached
   * route position `upto` — over the crossover behind that platform, by a siding or by a terminus.
   */
  previewTo(tr: Train, upto: number, st: string, dir: Dir, serve: Line): Trav[] | null {
    if (upto < tr.ri || upto >= tr.route.length) return null;
    const head = tr.route.slice(tr.ri, upto + 1);
    const at = tr.route[upto];
    const goal = this.platformGoal(st, dir, serve);
    const o: PlanOpts = { line: serve, ignoreClosed: true, express: true };
    const len = (p: Trav[]) => p.reduce((a, q) => a + q.e.len, 0);
    if (at.e.turn || at.e.term || at.e.siding) {
      const back = this.plan({ e: at.e, d: -at.d as 1 | -1 }, goal, o);
      const fwd = this.plan(at, goal, o);
      if (back && (!fwd || len(back) < len(fwd))) return [...head, ...back.slice(1)];
    }
    const legs = this.routeLegs(at, goal, o);
    if (!legs) return null;
    return [...head, ...legs[0].slice(1), ...(legs[1] ? legs[1].slice(1) : [])];
  }

  /** Platform of a station that serves passengers travelling in `dir`. */
  private platformGoal(st: string, dir: Dir, line?: Line) {
    const sense = dir ? 1 : -1;
    // passengers wait on their own line's platforms: a relief train must stop there, not on the other line's track
    const foreign = line === 'A' ? 'T' : line === 'T' ? 'A' : '';
    // with the running line through the station shut, its middle platform track stands in
    const shut = NET.st(st).platforms.some((e) => !e.siding && !e.term && e.closed && e.sense === sense);
    return (e: Edge) =>
      !!e.station && e.station.id === st && (e.term || (e.siding ? shut : !shut && e.sense === sense && e.kind !== foreign));
  }

  private planRescue(tr: Train) {
    const cur = this.cur(tr);
    const goal = this.platformGoal(tr.goalSt!, tr.goalDir, tr.serve);
    // running empty and non-stop, it may take the express tracks past the stations in between
    const o: PlanOpts = { line: tr.serve, ignoreClosed: true, express: tr.fault !== 1 };
    const len = (p: Trav[]) => p.reduce((a, q) => a + q.e.len, 0);
    // standing in a platform with a crossover behind it (or at a buffer stop): reverse on the spot
    if (tr.v < 0.01 && (cur.e.turn || cur.e.term || cur.e.siding)) {
      const back = this.plan({ e: cur.e, d: -cur.d as 1 | -1 }, goal, o);
      const fwd = this.plan(cur, goal, o);
      if (back && (!fwd || len(back) < len(fwd))) {
        this.reverse(tr);
        this.setRoute(tr, back);
        return;
      }
    }
    const p = this.routeVia(cur, goal, o);
    if (p) this.setRoute(tr, p);
  }

  private planDepot(tr: Train) {
    const cur = this.cur(tr);
    const best = this.routeVia(cur, (e: Edge) => !!e.depot, { line: tr.line, express: tr.fault !== 1 });
    if (best) this.setRoute(tr, best);
    else {
      // nothing reachable right now (e.g. closure): carry on to the terminus ahead
      const p = this.plan(cur, (e) => e.term, { line: tr.serve, ignoreClosed: true });
      if (p) this.setRoute(tr, p);
    }
  }

  private planMission(tr: Train) {
    if (tr.mission === 'depot') this.planDepot(tr);
    else if (tr.mission === 'rescue') this.planRescue(tr);
    else {
      if (tr.mission === 'turnback') tr.mission = 'service';
      this.planService(tr);
    }
  }

  // ------------------------------------------------------------ geometry

  private tail(tr: Train) {
    let rem = trainLen();
    let i = tr.ri;
    let s = tr.hs;
    for (;;) {
      if (s >= rem) {
        tr.ti = i;
        tr.ts = s - rem;
        return;
      }
      rem -= s;
      if (i === 0) {
        tr.ti = 0;
        tr.ts = 0;
        return;
      }
      i--;
      s = tr.route[i].e.len;
    }
  }

  private back(tr: Train, dist: number, out: { x: number; y: number }) {
    let i = tr.ri;
    let s = tr.hs - dist;
    while (s < 0 && i > 0) {
      i--;
      s += tr.route[i].e.len;
    }
    if (s < 0) s = 0;
    const q = tr.route[i];
    q.e.poly.at(q.d > 0 ? s : q.e.len - s, out);
  }

  private pose(tr: Train) {
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    const CARS = tr.cars.length;
    const CAR_LEN = (trainLen() + CAR_GAP) / CARS - CAR_GAP;
    for (let k = 0; k < CARS; k++) {
      const f = k * (CAR_LEN + CAR_GAP);
      this.back(tr, f, a);
      this.back(tr, f + CAR_LEN, b);
      const c = tr.cars[k];
      c.x = (a.x + b.x) / 2;
      c.y = (a.y + b.y) / 2;
      c.a = Math.atan2(a.y - b.y, a.x - b.x);
      if (k === 0) {
        tr.hx = a.x;
        tr.hy = a.y;
        tr.ha = c.a;
      }
    }
    this.back(tr, trainLen() / 2, a);
    tr.x = a.x;
    tr.y = a.y;
  }

  private rebuildOcc() {
    for (const e of NET.edges) e.occ.length = 0;
    for (const tr of this.trains) {
      if (tr.gone) continue;
      for (let i = tr.ti; i <= tr.ri; i++) {
        const q = tr.route[i];
        const a = i === tr.ti ? tr.ts : 0;
        const b = i === tr.ri ? tr.hs : q.e.len;
        q.e.occ.push(q.d > 0 ? { train: tr, lo: a, hi: b } : { train: tr, lo: q.e.len - b, hi: q.e.len - a });
      }
    }
  }

  // ------------------------------------------------------------ interlocking

  private tryClaim(tr: Train, i: number): boolean {
    const q = tr.route[i];
    const p = tr.route[i - 1];
    const nd = p.d > 0 ? p.e.to : p.e.from;
    const dir = q.e.sense * q.d;
    // a train only going as far as the turnback siding never reaches the bridge
    const skipWind = tr.mission === 'turnback';
    const tokenBusy = nd.junction && !!nd.token && nd.token !== tr;
    let busy = tokenBusy ? 1 : 0;
    const need: { blk: Block; free: boolean }[] = [];
    for (const b of q.e.blocks) {
      if (tr.blocks.has(b) || (skipWind && b.startsWith('WIND'))) continue;
      const blk = this.block(b);
      let free = blk.holders.size < blk.cap;
      if (free && blk.dirEx) for (const h of blk.holders.values()) if (h !== dir) free = false;
      if (!free) busy++;
      need.push({ blk, free });
    }
    // first come, first served: join each block's queue and respect whoever is ahead
    let ok = busy === 0;
    for (const n of need) {
      const qu = n.blk.queue;
      while (qu.length && this.t - qu[0].at > 1) qu.shift();
      let me = qu.find((w) => w.tr === tr);
      if (!me) {
        me = { tr, at: this.t, ready: false };
        qu.push(me);
      }
      me.at = this.t;
      me.ready = busy - (n.free ? 0 : 1) === 0;
      const head = qu.find((w) => w.ready || w.tr === tr);
      if (head && head.tr !== tr) ok = false;
    }
    if (!ok) return false;
    if (nd.junction) {
      nd.token = tr;
      tr.tokens.add(nd);
    }
    for (const b of q.e.blocks) {
      if (tr.blocks.has(b) || (skipWind && b.startsWith('WIND'))) continue;
      const blk = this.block(b);
      blk.holders.set(tr, dir);
      tr.blocks.add(b);
      const k = blk.queue.findIndex((w) => w.tr === tr);
      if (k >= 0) blk.queue.splice(k, 1);
    }
    return true;
  }

  private release(tr: Train) {
    const hi = Math.min(tr.claim, tr.route.length - 1);
    for (const b of tr.blocks) {
      let need = false;
      for (let i = tr.ti; i <= hi && !need; i++) if (tr.route[i].e.blocks.includes(b)) need = true;
      if (!need) {
        tr.blocks.delete(b);
        this.block(b).holders.delete(tr);
      }
    }
    for (const nd of tr.tokens) {
      let need = false;
      for (let i = tr.ti + 1; i <= hi && !need; i++) {
        const p = tr.route[i - 1];
        if ((p.d > 0 ? p.e.to : p.e.from) === nd) need = true;
      }
      if (!need) {
        tr.tokens.delete(nd);
        if (nd.token === tr) nd.token = null;
      }
    }
  }

  private freeAll(tr: Train) {
    for (const b of tr.blocks) this.block(b).holders.delete(tr);
    for (const nd of tr.tokens) if (nd.token === tr) nd.token = null;
    tr.blocks.clear();
    tr.tokens.clear();
  }

  // ------------------------------------------------------------ movement

  sigOn(s: Signal): boolean {
    return !!this.feat.signals && this.feat.signals.includes(s.id);
  }

  private patternStop(tr: Train, st: Station): boolean {
    return st.stop[tr.serve];
  }

  private shouldStop(tr: Train, e: Edge): boolean {
    if (e === tr.served) return false;
    if (tr.empty) return false;
    const st = e.station!;
    if (tr.alarm === 1) return true;
    const p = this.psd[st.id];
    if (p && p.state === 'repair' && !e.term) return false;
    return this.patternStop(tr, st);
  }

  private vlim(tr: Train, e: Edge): number {
    let v = NET.info.line[tr.line].speed * e.slow;
    // an empty train on the express tracks keeps express pace, so it does not hold up the trains behind
    if (e.kind === 'A' && tr.empty && tr.mission !== 'service') v = Math.max(v, NET.info.line.A.speed * e.slow);
    if (tr.fault === 1) v *= tr.mission === 'clear' ? 0.62 : 0.4;
    if (tr.wrong && !e.station) v *= 0.85;
    return v;
  }

  private limit(tr: Train): { d: number; reason: string; edge: Edge | null; vcap: number } {
    const R = tr.route;
    let dist = -tr.hs;
    let d = Infinity;
    let reason = '';
    let edge: Edge | null = null;
    let vcap = Infinity;
    const brake = (tr.v * tr.v) / (2 * BR);
    const claimRange = brake + 0.45;
    const look = brake + 1.3;
    // a closed section ahead is known well in advance, so the train waits at the last platform
    if (this.closures.size) {
      let far = -tr.hs;
      for (let i = tr.ri; i < R.length && far < 18; i++) {
        if (i > tr.ri && R[i].e.closed) {
          d = this.holdPoint(tr, i, far);
          reason = 'closed';
          edge = R[i].e;
          break;
        }
        far += R[i].e.len;
      }
    }
    for (let i = tr.ri; i < R.length; i++) {
      const e = R[i].e;
      const dir = R[i].d;
      const L = e.len;
      const start = dist;
      if (i > tr.ri) {
        if (start > look) break;
        if (e.closed) break;
        if (i > tr.claim) {
          if (start - 0.03 >= d - 1e-6 || start > claimRange) break;
          // Never lock a junction that a train standing just beyond it leaves no room to clear:
          // that train may need the junction itself to reverse out.
          let room = Infinity;
          for (const oc of e.occ) {
            if (oc.train === tr) continue;
            room = Math.min(room, dir > 0 ? oc.lo : L - oc.hi);
          }
          if (room < GAP + 0.25) {
            const dd = Math.min(start - 0.03, start + room - GAP);
            if (dd < d) {
              d = dd;
              reason = 'train';
              edge = e;
            }
            break;
          }
          if (this.tryClaim(tr, i)) tr.claim = i;
          else {
            d = start - 0.03;
            reason = 'block';
            edge = e;
            break;
          }
        }
        const vl = this.vlim(tr, e);
        vcap = Math.min(vcap, Math.sqrt(vl * vl + 2 * BR * Math.max(0, start)));
      }
      for (const oc of e.occ) {
        if (oc.train === tr) continue;
        let lo = oc.lo;
        let hi = oc.hi;
        if (dir < 0) {
          const a = L - hi;
          hi = L - lo;
          lo = a;
        }
        if (i === tr.ri) {
          if (hi <= tr.hs + 1e-6) continue;
          if (lo < tr.hs) lo = tr.hs;
        }
        const dd = dist + lo - GAP;
        if (dd < d) {
          d = dd;
          reason = 'train';
          edge = e;
        }
      }
      if (i === R.length - 1) {
        const dd = dist + L - 0.04;
        if (dd < d) {
          d = dd;
          reason = 'end';
          edge = e;
        }
      } else if (e.station && this.shouldStop(tr, e)) {
        const sp = L - 0.04;
        if (!(i === tr.ri && tr.hs > sp + 0.03)) {
          const dd = dist + sp;
          if (dd < d) {
            d = dd;
            reason = 'station';
            edge = e;
          }
        }
      }
      if (dir === 1 && e.signal && e.signal.red && this.sigOn(e.signal)) {
        const dd = dist + L - 0.03;
        if (dd < d && dd > -0.05) {
          d = dd;
          reason = 'signal';
          edge = e;
        }
      }
      dist += L;
    }
    return { d, reason, edge, vcap };
  }

  /** Where to wait for a closed section: the last platform before it. */
  private holdPoint(tr: Train, i: number, start: number): number {
    let dist = start;
    for (let p = i - 1; p >= tr.ri; p--) {
      const e = tr.route[p].e;
      dist -= e.len;
      if (e.station) {
        const sp = e.len - 0.04;
        if (p > tr.ri || tr.hs <= sp + 0.03) return dist + sp;
        break;
      }
    }
    return start - 0.03;
  }

  private reverse(tr: Train) {
    const occ = tr.route.slice(tr.ti, tr.ri + 1);
    const headLen = occ[occ.length - 1].e.len;
    const tailLen = occ[0].e.len;
    const nr = occ.reverse().map((q) => ({ e: q.e, d: -q.d as 1 | -1 }));
    const nts = headLen - tr.hs;
    const nhs = tailLen - tr.ts;
    tr.route = nr;
    tr.ri = nr.length - 1;
    tr.hs = nhs;
    tr.ti = 0;
    tr.ts = nts;
    tr.claim = tr.ri;
    tr.ptsDone.clear();
    tr.wrong = false;
    this.tail(tr);
    this.release(tr);
  }

  private stepTrain(tr: Train, dt: number) {
    if (tr.alarm === 2) {
      tr.alarmT -= dt;
      if (tr.alarmT <= 0) {
        tr.alarm = 0;
        this.sfx.push('good');
      }
    }
    if (tr.state === 'dwell') {
      this.dwell(tr, dt);
      if (tr.state === 'dwell') return;
    }
    if (tr.state === 'clearing') {
      tr.clearT += dt;
      if (tr.clearT >= (tr.thenSt ? 3 : 4.5)) {
        const st = tr.route[tr.ri].e.station!;
        const here = tr.route[tr.ri];
        // detrained passengers wait for the next train the same way; at a terminus they have arrived
        if (here.e.term) this.delivered += tr.load;
        else this.crowd[st.id][NET.info.pool(st.id, tr.serve)][dirOf(this.heading(tr))] += tr.load;
        tr.load = 0;
        tr.empty = true;
        tr.served = here.e;
        this.sfx.push('good');
        if (tr.autoDepot) this.sendDepot(tr);
        else if (tr.thenSt) {
          // drag-back order: turn round and run empty to the chosen station
          tr.mission = 'rescue';
          tr.goalSt = tr.thenSt;
          tr.thenSt = null;
          tr.keep = true;
          tr.state = 'run';
          this.planRescue(tr);
          this.sfx.push('chime');
        } else {
          tr.state = 'cleared';
          this.alert(`${tr.code} 已清客 — 拖到${NET.info.depotName}`, 'info');
        }
      }
      return;
    }
    if (tr.state === 'cleared' || tr.state === 'parked') return;
    if (tr.state === 'pause') {
      tr.pauseT -= dt;
      if (tr.pauseT > 0) return;
      tr.state = 'run';
      this.reverse(tr);
      this.planMission(tr);
    }

    if (this.feat.points) this.checkPoints(tr);
    if (!tr.throatDone) this.checkThroat(tr);
    this.checkAlt(tr);

    const lim = this.limit(tr);
    tr.reason = lim.reason;
    const vmax = Math.min(this.vlim(tr, tr.route[tr.ri].e), lim.vcap);
    const allow = lim.d > 0.004 ? Math.max(0.025, Math.sqrt(2 * BR * lim.d)) : 0;
    const target = Math.min(vmax, allow);
    if (tr.v < target) tr.v = Math.min(target, tr.v + ACC * dt);
    else tr.v = Math.max(target, tr.v - BR * 1.7 * dt);

    let adv = Math.min(tr.v * dt, Math.max(0, lim.d));
    if (adv > 0) {
      tr.hs += adv;
      while (tr.hs > tr.route[tr.ri].e.len && tr.ri < tr.route.length - 1 && tr.ri < tr.claim) {
        tr.hs -= tr.route[tr.ri].e.len;
        tr.ri++;
      }
      const L = tr.route[tr.ri].e.len;
      if (tr.hs > L) tr.hs = L;
      this.tail(tr);
      if (tr.ti > 6) {
        const cut = tr.ti - 2;
        tr.route.splice(0, cut);
        tr.ri -= cut;
        tr.ti -= cut;
        tr.claim -= cut;
      }
      this.release(tr);
    }

    // priority tracking: an express crawling behind another train on shared track
    const e = tr.route[tr.ri].e;
    const held = (lim.reason === 'train' || lim.reason === 'block') && allow < vmax * 0.95;
    if (held && tr.serve === 'A' && NET.info.link.has(e) && tr.mission === 'service') tr.blockedT += dt;
    else tr.blockedT = Math.max(0, tr.blockedT - dt * 2);

    if (tr.v < 0.02 && tr.state === 'run') tr.held += dt;
    else if (tr.v > 0.08) tr.held = 0;
    if (tr.v < 0.03 && lim.d < 0.012) {
      tr.v = 0;
      if (lim.reason === 'station' && lim.edge === e) this.beginDwell(tr, e, false);
      else if (lim.reason === 'end') this.arrive(tr);
    }
  }

  private distToNode(tr: Train, j: number): number {
    let d = -tr.hs;
    for (let i = tr.ri; i <= j; i++) d += tr.route[i].e.len;
    return d;
  }

  private checkPoints(tr: Train) {
    for (const p of NET.points) {
      if (tr.ptsDone.has(p.id) || !this.ptsOn(p)) continue;
      for (let j = tr.ri; j < tr.route.length - 1 && j < tr.ri + 3; j++) {
        const q = tr.route[j];
        if ((q.d > 0 ? q.e.to : q.e.from) !== p.node || q.d < 0) continue;
        if (this.distToNode(tr, j) > 0.55) break;
        tr.ptsDone.add(p.id);
        if (tr.mission !== 'service') break; // a train on special orders keeps its own route
        const chosen = p.opts[p.set];
        const other = p.opts[p.set ? 0 : 1];
        const wrong = !p.free && (p.set === 0) !== (tr.serve === 'A');
        if (tr.route[j + 1].e !== chosen) {
          const hd = q.e.sense * q.d;
          let np: Trav[] | null = null;
          for (const g of this.serviceGoals(tr, hd)) {
            np = this.plan(q, (e) => e.term && e.station!.id === g, { line: tr.serve, ignoreClosed: true, ban: other });
            if (np) break;
          }
          if (np) this.setRoute(tr, np, j);
        }
        if (wrong && tr.mission === 'service') {
          this.misroutes++;
          this.pen.misroute += 150;
          tr.misrouted = true;
          this.alert(`${tr.code} ${NET.info.wrongMsg(tr.serve)}`, 'warn');
          this.fx.push({ x: p.x, y: p.y, text: '誤入', color: '#ff5a6a', t: 0 });
        } else if (tr.mission === 'service') {
          this.fx.push({ x: p.x, y: p.y, text: p.free ? `經${p.names[p.set]}` : '✓', color: '#5ef2a8', t: 0 });
        }
        break;
      }
    }
  }

  /** Whether the player works these points in this level. */
  ptsOn(p: { id: string }): boolean {
    const f = this.feat.points;
    return f === true || (Array.isArray(f) && f.includes(p.id));
  }

  /**
   * Where a station has two platform tracks for one direction, pick between them on the
   * approach: the usual one, or the other if a train is standing in it.
   */
  private checkAlt(tr: Train) {
    for (let j = tr.ri + 1; j < tr.route.length && j <= tr.ri + 3; j++) {
      const e = tr.route[j].e;
      if (!e.alt) continue;
      if (tr.altDone === e) return;
      const rem = this.distToNode(tr, j - 1);
      if (rem > 1.4) return;
      if (rem < 0.5) {
        tr.altDone = e; // past the points: committed
        return;
      }
      // busy = a train standing in the platform, or one ahead of this train about to
      const busy = (x: Edge) => x.occ.some((q) => q.train !== tr);
      let ahead = busy(e);
      for (let q = tr.ri + 1; q < j && !ahead; q++) ahead = busy(tr.route[q].e);
      if (!ahead) return;
      const free = e.station!.platforms.some((x) => x !== e && x.alt && x.sense === e.sense && !busy(x));
      if (!free) return;
      const last = tr.route[tr.route.length - 1].e;
      const p = this.plan(this.cur(tr), (x) => x === last, { line: tr.serve, ignoreClosed: true, avoid: e });
      if (p && !p.some((q) => q.e === e)) {
        const other = p.find((q) => q.e.station === e.station);
        this.setRoute(tr, p);
        tr.altDone = other ? other.e : e;
      }
      return;
    }
  }

  /** Pick the free terminal platform shortly before reaching the throat. */
  private checkThroat(tr: Train) {
    const last = tr.route[tr.route.length - 1].e;
    if (!last.term || tr.route.length - 1 === tr.ri) return;
    const rem = this.distToNode(tr, tr.route.length - 1);
    if (rem > 2.0) return;
    tr.throatDone = true;
    if (rem < 1.3) return;
    const st = last.station!.id;
    const p = this.plan(this.cur(tr), (e) => e.term && e.station!.id === st, { line: tr.serve, ignoreClosed: true, dyn: tr });
    if (p && p[p.length - 1].e !== last) {
      this.setRoute(tr, p);
      tr.throatDone = true;
    }
  }

  // ------------------------------------------------------------ stations

  private remainingStops(tr: Train): number {
    let n = 0;
    for (let i = tr.ri; i < tr.route.length; i++) {
      const e = tr.route[i].e;
      if (e.station && (i === tr.route.length - 1 || this.patternStop(tr, e.station))) n++;
    }
    return n;
  }

  private beginDwell(tr: Train, e: Edge, turn: boolean) {
    tr.state = 'dwell';
    tr.dwellEdge = e;
    tr.dwellT = 0;
    tr.turn = turn;
    const st = e.station!;
    const pf = this.psd[st.id];
    if (pf && pf.state === 'fault' && !e.term) return; // doors cannot open
    if (!tr.empty && tr.load > 0) {
      const rem = this.remainingStops(tr);
      let frac = turn || rem <= 1 ? 1 : Math.min(0.75, NET.info.alight / rem);
      // park opening: a large share of an outbound train changes at Sunny Bay for Disneyland
      const toPark = this.tod().toPark;
      const park0 = !!NET.drl && st.id === NET.drl.at;
      if (park0 && toPark > 0.5 && this.heading(tr) > 0) frac = Math.max(frac, 0.5);
      const n = Math.round(tr.load * frac);
      tr.load -= n;
      // at Sunny Bay part of a Tung Chung Line train is only changing for Disneyland
      const park = park0 && tr.serve === 'T' ? n * toPark : 0;
      this.drl.waitSun += park;
      this.delivered += n - park;
      if (n >= 8) this.fx.push({ x: st.x, y: st.y, text: `+${n * PAX}`, color: NET.info.line[tr.serve].night.fx, t: 0 });
    }
  }

  private dwell(tr: Train, dt: number) {
    const e = tr.dwellEdge!;
    const st = e.station!;
    tr.v = 0;
    tr.dwellT += dt;
    const p = this.psd[st.id];
    const slow = p && p.state === 'fault' && !e.term;
    const lastTrip = tr.turn && tr.oneTrip && e !== tr.rescueEdge;
    // a train about to turn back in the siding takes nobody further than this stop
    const endOfRun = tr.mission === 'turnback' && !tr.turn && this.remainingStops(tr) <= 1;
    const canBoard = !tr.empty && tr.mission !== 'depot' && tr.mission !== 'npc' && !endOfRun && tr.alarm !== 1 && !lastTrip && !slow;
    // passengers only board a train going their way; at a terminus that is the way back out
    const hd = this.heading(tr);
    const bd: Dir = dirOf(tr.turn ? -hd : hd);
    const wait = this.crowd[st.id][NET.info.pool(st.id, tr.serve)];
    if (canBoard && st.stop[tr.serve]) {
      const n = Math.min(wait[bd], tr.cap - tr.load, 60 * dt);
      if (n > 0) {
        wait[bd] -= n;
        tr.load += n;
      }
    }
    if (tr.alarm === 1) return; // held until staff reset the alarm
    const min = slow ? 9 : e.term ? 4.5 : 3.2;
    const max = 8.5;
    const more = canBoard && wait[bd] > 1 && tr.load < tr.cap - 1;
    if (tr.dwellT < min || (more && tr.dwellT < max)) return;
    tr.served = e;
    tr.state = 'run';
    tr.dwellEdge = null;
    if (tr.turn) {
      tr.turn = false;
      this.reverse(tr);
      if (tr.oneTrip && e !== tr.rescueEdge) {
        tr.mission = 'depot';
        tr.empty = true;
        tr.oneTrip = false;
      }
      this.planMission(tr);
    }
  }

  private arrive(tr: Train) {
    const e = tr.route[tr.ri].e;
    if (tr.mission === 'npc') {
      // off the shared section: gone
      tr.gone = true;
      this.freeAll(tr);
      return;
    }
    if (NET.info.loop && tr.mission === 'service' && e.station && NET.info.loop.includes(e.station.id)) {
      // end of this route: everyone off, then the same vehicle carries on round as the other route
      this.beginDwell(tr, e, false);
      tr.serve = tr.serve === 'A' ? 'T' : 'A';
      tr.oneTrip = false;
      this.planService(tr);
      return;
    }
    if (e.depot) {
      this.enterDepot(tr);
      return;
    }
    if (e.siding) {
      // a middle platform track: a train turning short there sets down and picks up like at a terminus
      const relief = tr.mission === 'rescue' && !!e.station && e.station.id === tr.goalSt;
      if (e.station && (tr.mission === 'turnback' || relief) && !this.suspended.has(e.station.id)) {
        if (relief) this.intoService(tr, e);
        this.beginDwell(tr, e, true);
        return;
      }
      tr.state = 'pause';
      tr.pauseT = 2.2;
      return;
    }
    if (e.term) {
      if (tr.mission === 'depot' || (tr.mission === 'rescue' && e.station!.id !== tr.goalSt)) {
        tr.state = 'pause';
        tr.pauseT = 2;
        return;
      }
      if (tr.mission === 'rescue') this.intoService(tr, e);
      if (tr.mission === 'clear') {
        tr.state = 'clearing';
        tr.clearT = 0;
        return;
      }
      this.beginDwell(tr, e, true);
      return;
    }
    if (e.station) {
      if (tr.mission === 'rescue') {
        this.intoService(tr, e);
        this.planService(tr);
        this.beginDwell(tr, e, false);
        return;
      }
      if (tr.mission === 'clear') {
        tr.state = 'clearing';
        tr.clearT = 0;
        return;
      }
    }
    // stranded with no onward route: try again shortly
    tr.state = 'pause';
    tr.pauseT = 3;
  }

  private intoService(tr: Train, e: Edge) {
    tr.mission = 'service';
    tr.empty = false;
    tr.oneTrip = !tr.keep;
    tr.keep = false;
    tr.rescueEdge = e;
    this.sfx.push('chime');
  }

  private enterDepot(tr: Train) {
    tr.gone = true;
    this.freeAll(tr);
    this.depot.push({ code: tr.code, line: tr.line, readyAt: tr.fault ? this.t + 25 : this.t + 4, out: false, slot: this.freeSlot(tr.line) });
    this.sfx.push('good');
  }

  // ------------------------------------------------------------ player commands

  private nextPlatforms(tr: Train): { e: Edge; i: number }[] {
    const out: { e: Edge; i: number }[] = [];
    let d = -tr.hs;
    for (let i = tr.ri; i < tr.route.length && out.length < 2; i++) {
      const e = tr.route[i].e;
      if (e.station && e !== tr.served) {
        const here = i === tr.ri && tr.v < 0.01 && Math.abs(tr.hs - (e.len - 0.04)) < 0.03;
        const need = (tr.v * tr.v) / (2 * BR) + 0.02;
        if (here || d + e.len - 0.04 >= need) out.push({ e, i });
      }
      d += e.len;
    }
    return out;
  }

  private orderClear(tr: Train, at: Edge, autoDepot: boolean) {
    // look the platform up again: the train may have moved on since the order was offered
    let i = -1;
    for (let q = tr.ri; q < tr.route.length && i < 0; q++) if (tr.route[q].e === at) i = q;
    if (i < 0 || tr.gone || tr.mission === 'clear' || (i === tr.ri && tr.served === at)) return;
    tr.route = tr.route.slice(0, i + 1);
    tr.claim = Math.min(tr.claim, i);
    tr.mission = 'clear';
    tr.goalSt = tr.route[i].e.station!.id;
    tr.autoDepot = autoDepot;
    tr.oneTrip = false;
    if (tr.state === 'dwell' && tr.dwellEdge !== tr.route[i].e) tr.state = 'run';
    if (tr.state === 'dwell') {
      tr.state = 'clearing';
      tr.clearT = 0;
    }
    this.release(tr);
    this.sfx.push('snap');
  }

  private sendDepot(tr: Train) {
    if (tr.gone) return;
    tr.mission = 'depot';
    tr.empty = true;
    tr.state = 'run';
    if (tr.fault) tr.fault = 2;
    this.planDepot(tr);
    this.sfx.push('chime');
  }

  private wrongSet(): Set<Edge> {
    const s = new Set<Edge>();
    if (this.closures.has('bridgeDN') && !this.closures.has('bridgeUP')) for (const e of NET.sets.wrongBridge) s.add(e);
    if (this.closures.has('lakDN')) for (const e of NET.sets.wrongLak) s.add(e);
    return s;
  }

  private singlePlan(tr: Train): Trav[] | null {
    const ws = this.wrongSet();
    if (!ws.size || tr.wrong) return null;
    let blocked = false;
    for (let i = tr.ri + 1; i < tr.route.length; i++) if (tr.route[i].e.closed) blocked = true;
    if (!blocked) return null;
    const last = tr.route[tr.route.length - 1].e;
    return this.plan(this.cur(tr), (e) => e === last, { line: tr.serve, wrong: ws });
  }

  /** Why a train offers no drop targets right now (shown when the player tries to drag it). */
  whyNot(tr: Train): string {
    if (tr.alarm) return `${tr.code}：先點擊處理緊急掣`;
    if (tr.mission === 'depot') return tr.fault ? `${tr.code} 故障車正回廠` : `${tr.code} 已駛入車廠範圍`;
    if (tr.mission === 'clear') return `${tr.code} 正前往下一站清客`;
    if (tr.mission === 'rescue' || tr.empty) return `${tr.code} 空車行駛中`;
    if (tr.mission === 'turnback') return `${tr.code} 正在折返`;
    const busy = this.trains.filter((q) => (q.mission === 'clear' && q.thenSt) || (q.mission === 'rescue' && q.keep)).length;
    if (busy >= 3) return '已有三列車掉頭中，等一列完成先';
    return `${tr.code} 而家冇得掉頭`;
  }

  /** Valid drop zones when the player drags a running train. */
  trainZones(tr: Train): Zone[] {
    if (tr.mission === 'npc') return [];
    const z: Zone[] = [];
    if (tr.gone) return z;
    if (tr.state === 'parked') {
      // A spare train stabled in a siding: wake it up and send it straight to a station.
      return this.stationTargets(tr.line, (st, d, serve, keep) => {
        if (tr.state !== 'parked') return;
        tr.state = 'run';
        tr.mission = 'rescue';
        tr.serve = serve;
        tr.goalSt = st.id;
        tr.goalDir = d;
        tr.keep = keep;
        this.planRescue(tr);
        this.sfx.push('chime');
        this.hintDone++;
      });
    }
    // A train running empty — back to the depot, or on its way somewhere — can be given new
    // orders at once: drop it on any station and it goes there instead.
    if ((tr.mission === 'depot' || tr.mission === 'rescue') && !tr.fault && !tr.alarm && tr.state === 'run') {
      const here = this.cur(tr).e;
      if (here.kind === 'D' || here.depot) return z; // already on the depot lead
      const zs = this.stationTargets(tr.line, (st, d, serve, keep) => {
        if (tr.gone || this.cur(tr).e.kind === 'D') return;
        tr.autoDepot = false;
        tr.oneTrip = false;
        tr.thenSt = null;
        tr.serve = serve;
        tr.empty = true;
        const direct = this.plan(this.cur(tr), this.platformGoal(st.id, d, serve), { line: serve, ignoreClosed: true, express: true });
        const np = this.nextPlatforms(tr)[0];
        if (direct || !np) {
          tr.mission = 'rescue';
          tr.goalSt = st.id;
          tr.goalDir = d;
          tr.keep = keep;
          this.planRescue(tr);
        } else {
          // the station lies behind: stop at the next platform, turn round there and run back
          tr.mission = 'depot'; // (so the stop order below is accepted)
          this.orderClear(tr, np.e, false);
          tr.thenSt = st.id;
          tr.goalDir = d;
        }
        this.sfx.push('chime');
        this.hintDone++;
      });
      for (const q of zs) {
        q.preview = () => {
          const direct = this.plan(this.cur(tr), this.platformGoal(q.st!, q.dir!), { line: tr.serve, ignoreClosed: true, express: true });
          if (direct) return direct;
          const np = this.nextPlatforms(tr)[0];
          return np ? this.previewTo(tr, np.i, q.st!, q.dir!, tr.serve) : null;
        };
        z.push(q);
      }
      if (tr.mission === 'rescue') {
        z.push({ kind: 'depot', x: NET.depotPos.x, y: NET.depotPos.y, label: '改為回廠', exec: () => this.sendDepot(tr) });
      }
      return z;
    }
    if (tr.fault === 1 && tr.mission !== 'clear') {
      for (const np of this.nextPlatforms(tr)) {
        const st = np.e.station!;
        z.push({ kind: 'clear', x: st.x, y: st.y, label: '清客', exec: () => this.orderClear(tr, np.e, false) });
      }
    }
    if (tr.state === 'cleared') {
      z.push({ kind: 'depot', x: NET.depotPos.x, y: NET.depotPos.y, label: '直飛回廠', exec: () => this.sendDepot(tr) });
    } else if (this.feat.withdraw !== false && tr.mission === 'service' && !tr.fault && !tr.alarm) {
      // too many trains out: any train can be told to put its passengers off at the next
      // station and run back to the depot
      const np = this.nextPlatforms(tr).find((q) => this.patternStop(tr, q.e.station!) || q.e.term);
      if (np) z.push({ kind: 'depot', x: NET.depotPos.x, y: NET.depotPos.y, label: '清客回廠', exec: () => this.orderClear(tr, np.e, true) });
    }
    if (this.feat.control !== false && tr.mission === 'service' && tr.state !== 'cleared' && !tr.fault && !tr.alarm && !tr.empty) {
      // Drag to any station: put passengers off at the next station, then run there empty and non-stop
      // (turning round first if the station is behind).
      const hd = this.heading(tr);
      const order = NET.info.line[tr.serve].order;
      const np = this.nextPlatforms(tr).find((q) => q.e.term || (q.e.station!.stop[tr.serve] && order.includes(q.e.station!.id)));
      const at = np ? order.indexOf(np.e.station!.id) : -1;
      // at most three such moves at once: more empty trains weaving back would jam the line
      const busy = this.trains.filter((q) => (q.mission === 'clear' && q.thenSt) || (q.mission === 'rescue' && q.keep)).length;
      // Where there is no crossover behind the next station the train turns at the nearest
      // siding or terminus instead: slower, but any train in service can be sent back.
      if (np && at >= 0 && busy < 3) {
        for (let k = 0; k < order.length; k++) {
          if (k === at) continue; // that is where it puts its passengers off
          // a station behind means turning round; one ahead is reached non-stop the same way
          const behind = hd > 0 ? k < at : k > at;
          const dir: Dir = (hd > 0) !== behind ? 1 : 0;
          const st = NET.st(order[k]);
          z.push({
            kind: 'reverse', x: st.x, y: st.y, label: behind ? '掉頭直去' : '飛站直去', minor: true, st: st.id, dir,
            preview: () => this.previewTo(tr, np.i, st.id, dir, tr.serve),
            exec: () => {
              this.orderClear(tr, np.e, false);
              if (tr.mission === 'clear') {
                this.hintDone++;
                tr.thenSt = st.id;
                tr.goalDir = dir;
              }
            },
          });
        }
      }
    }
    if (this.feat.turnback && tr.mission === 'service' && !tr.fault && (NET.id !== 'tcl' || tr.line === 'T' || this.bridgeShut)) {
      for (const name in NET.info.sidings) {
        const sid = NET.E(name);
        if (sid.occ.length) continue;
        const p = this.plan(this.cur(tr), (e) => e === sid, { line: tr.serve, ignoreClosed: true });
        // only a siding ahead on this trip: the plan must not run through a terminus first
        if (!p || p.length < 2 || p.slice(1).some((q) => q.e.term)) continue;
        const sd = NET.info.sidings[name];
        const st = NET.st(sd.st);
        const o = (st.offMax + 0.42) * -st.side;
        z.push({
          kind: 'turnback', x: st.x + st.nx * o, y: st.y + st.ny * o, label: sd.label, route: p,
          exec: () => {
            tr.mission = 'turnback';
            // keeps turning there on later trips while the line beyond is shut
            tr.shortWork = !NET.info.shutSiding || NET.info.shutSiding === name;
            this.setRoute(tr, p);
            this.sfx.push('snap');
            this.hintDone++;
          },
        });
      }
    }
    // One fleet, two northern ends: a train in service can be sent to the other one.
    if (NET.info.reroute && this.feat.control !== false && tr.mission === 'service' && !tr.fault && !tr.alarm && tr.state !== 'cleared') {
      const other: Line = tr.serve === 'A' ? 'T' : 'A';
      const end = NET.info.ends(other, 1)[0];
      const st = NET.st(end);
      if (!this.suspended.has(end)) {
        z.push({
          kind: 'reroute', x: st.x, y: st.y, label: `改往${st.name}`,
          exec: () => {
            tr.serve = other;
            tr.ptsDone.clear();
            if (this.heading(tr) > 0 && !this.cur(tr).e.term) this.planService(tr);
            this.sfx.push('snap');
            this.hintDone++;
          },
        });
      }
    }
    const sp = this.singlePlan(tr);
    if (sp) {
      const pos = NET.info.slZone(sp.map((q) => q.e.name));
      z.push({
        kind: 'single', x: pos.x, y: pos.y, label: '單線雙程', route: sp,
        exec: () => {
          tr.wrong = true;
          this.setRoute(tr, sp);
          this.sfx.push('snap');
        },
      });
    }
    return z;
  }

  /** Valid drop zones when the player drags a stabled train out of the depot. */
  depotZones(dt: DepotTrain): Zone[] {
    const z: Zone[] = [];
    if (dt.out || dt.readyAt > this.t || this.feat.depotLocked) return z;
    {
      z.push({ kind: 'dispatch', x: NET.zoneUp.x, y: NET.zoneUp.y, label: `往${NET.info.city}`, exec: () => this.dispatch(dt, 'E', 'service', NET.info.exitGoal('E', dt.line)) });
      z.push({
        kind: 'dispatch', x: NET.zoneDn.x, y: NET.zoneDn.y, label: `往${NET.info.line[dt.line].dn}`,
        exec: () => this.dispatch(dt, NET.info.outExit ? NET.info.outExit(dt.line) : 'W', 'service', NET.info.exitGoal('W', dt.line)),
      });
    }
    for (const zn of this.stationTargets(dt.line, (st, d, serve, keep) =>
      this.dispatch(dt, NET.info.exitFor(st, d), 'rescue', st.id, d, keep, serve),
    )) z.push(zn);
    return z;
  }

  /** No service can reach this platform for now (station id, or id + line + direction). */
  isSuspended(st: string, line: Line, d: Dir): boolean {
    return this.suspended.has(st) || this.suspended.has(st + line + d);
  }

  /**
   * Drop targets for an idle train (in the depot or a siding): every station, one target per
   * direction of travel. It runs there non-stop. A crowded platform makes it a relief train
   * (one trip, then back to the depot); otherwise it starts service from there. Stations served
   * only by the other line are offered too — the train then works that line in an emergency.
   */
  private stationTargets(line: Line, go: (st: Station, d: Dir, serve: Line, keep: boolean) => void): Zone[] {
    const z: Zone[] = [];
    for (const st of NET.stations) {
      if (this.suspended.has(st.id)) continue;
      const own = NET.info.line[line].order.includes(st.id);
      // one fleet: any vehicle works whichever route calls at the station
      const serves: Line[] = NET.info.oneFleet ? ['A', 'T'] : [own ? line : line === 'A' ? 'T' : 'A'];
      for (const serve of serves) {
        if (!NET.info.line[serve].order.includes(st.id)) continue;
        const bk = NET.info.pool(st.id, serve);
        if (st.rate[bk] <= 0) continue;
        for (const d of [0, 1] as const) {
          if (d === 0 ? st.up[bk] <= 0 : st.up[bk] >= 1) continue;
          if (this.isSuspended(st.id, serve, d)) continue;
          const relief = this.pressureDir(st.id, serve, d) >= 0.45;
          const to = NET.info.toward ? NET.info.toward(st.id, serve, d) : d === 0 ? NET.info.city : NET.info.away(serve, st.id);
          const p = this.sidePos(st.id, d);
          z.push({
            kind: 'rescue', x: p.x, y: p.y, label: `${relief ? '救場' : own || NET.info.oneFleet ? '直達' : '代行'}往${to}`, minor: !relief, st: st.id, dir: d,
            exec: () => go(st, d, serve, !relief),
          });
        }
      }
    }
    return z;
  }

  /** How badly a station needs an extra train on a line, and in which direction. */
  pressure(stId: string, line: Line): { dir: Dir; p: number } {
    const p = [this.pressureDir(stId, line, 0), this.pressureDir(stId, line, 1)];
    return p[0] >= p[1] ? { dir: 0, p: p[0] } : { dir: 1, p: p[1] };
  }

  /** Crowding of one platform (1 = at its limit); an announced wave counts as one more. */
  pressureDir(stId: string, line: Line, d: Dir): number {
    if (this.isSuspended(stId, line, d)) return 0;
    const bk = NET.info.pool(stId, line);
    const wave = this.incoming.some((q) => q.st === stId && q.line === bk && q.dir === d) ? 1 : 0;
    return this.crowd[stId][bk][d] / platCap(NET.st(stId), bk) + wave;
  }

  /** Map position of a station's drop target for one direction of travel. */
  sidePos(stId: string, d: Dir) {
    const st = NET.st(stId);
    if (st.term) return { x: st.x, y: st.y };
    // beside the station, on the side of the track that direction uses (trains keep left)
    const o = (st.offMax + 0.42) * (d ? 1 : -1);
    return { x: st.x + st.nx * o, y: st.y + st.ny * o };
  }

  dispatch(dt: DepotTrain, exit: 'E' | 'W', mission: Mission, st: string | null, dir: Dir = 0, keep = false, serve: Line = dt.line) {
    if (dt.out) return;
    dt.out = true;
    this.pending.push({ dt, exit, mission, st, dir, keep, serve });
    this.sfx.push('chime');
    this.hintDone++;
  }

  private spawnPending() {
    for (let k = 0; k < this.pending.length; k++) {
      const p = this.pending[k];
      const names = NET.stubs[p.exit];
      const stub = NET.E(names[0]);
      const out = NET.E(names[1]);
      const inn = NET.E(names[2]);
      if (stub.occ.length || out.occ.length || inn.occ.length || stub.to.token) continue;
      const start: Trav = { e: stub, d: 1 };
      let route: Trav[] | null;
      if (p.mission === 'rescue') route = this.routeVia(start, this.platformGoal(p.st!, p.dir, p.serve), { line: p.serve, ignoreClosed: true, express: true });
      else {
        // straight to that terminus, or by way of a place to turn round if it lies behind
        const goal = p.st || NET.info.exitGoal(p.exit, p.dt.line);
        const turn = NET.info.loop;
        route = turn
          ? this.plan(start, (e) => !!e.station && turn.includes(e.station.id), { line: p.serve, ignoreClosed: true })
          : this.routeVia(start, (e) => e.term && e.station!.id === goal, { line: p.dt.line, ignoreClosed: true });
      }
      this.pending.splice(k, 1);
      if (!route) {
        // nowhere to go from here: the train stays in the depot
        p.dt.out = false;
        k--;
        continue;
      }
      this.depot.splice(this.depot.indexOf(p.dt), 1);
      const tr = this.mkTrain(p.dt.line, p.dt.code, [start], stub.len - 0.03);
      tr.mission = p.mission;
      tr.empty = p.mission === 'rescue';
      tr.goalSt = p.mission === 'rescue' ? p.st : null;
      tr.goalDir = p.dir;
      tr.keep = p.keep;
      tr.serve = p.serve;
      // while the line is cut, a train sent out towards the closure turns short of it
      this.setRoute(tr, route);
      if (this.bridgeShut && p.mission === 'service') {
        tr.shortWork = true;
        this.planService(tr);
      }
      stub.occ.push({ train: tr, lo: 0, hi: stub.len });
      return;
    }
  }

  /**
   * Vehicles of other routes: each flow enters the shared track from a stub at intervals, calls at
   * every stop on the way and leaves by another stub. They take up track and platform time like
   * any train, but carry none of the passengers the player is responsible for.
   */
  private spawnNpc(dt: number) {
    const flows = NET.info.npc!;
    const mul = this.level.npc ?? 1;
    if (mul <= 0) return;
    for (let i = 0; i < flows.length; i++) {
      const f = flows[i];
      if (this.npcT[i] === undefined) this.npcT[i] = (f.every / mul) * (0.15 + 0.85 * this.rand());
      this.npcT[i] -= dt;
      if (this.npcT[i] > 0) continue;
      const stub = NET.E(f.from);
      const next = stub.to.edges.find((x) => x !== stub && x.from === stub.to);
      // wait for the way in to be clear
      if (stub.occ.length || (next && next.occ.length) || stub.to.token) continue;
      const goal = NET.E(f.to);
      const start: Trav = { e: stub, d: 1 };
      const route = this.plan(start, (e) => e === goal, { line: 'T', ignoreClosed: true, express: true });
      this.npcT[i] = (f.every / mul) * (0.8 + 0.4 * this.rand());
      if (!route) continue;
      const tr = this.mkTrain('T', f.code, [start], stub.len - 0.03);
      tr.mission = 'npc';
      tr.load = 0;
      this.setRoute(tr, route);
      stub.occ.push({ train: tr, lo: 0, hi: stub.len });
    }
  }

  tapTargets(): TapTarget[] {
    const out: TapTarget[] = [];
    for (const s of NET.signals) {
      if (!this.sigOn(s)) continue;
      out.push({
        kind: 'signal', x: s.x, y: s.y,
        exec: () => {
          s.red = !s.red;
          this.sfx.push('snap');
          this.hintDone++;
        },
      });
    }
    for (const tr of this.trains) {
      if (tr.alarm !== 1 || tr.gone) continue;
      out.push({
        kind: 'alarm', x: tr.x, y: tr.y,
        exec: () => {
          tr.alarm = 2;
          tr.alarmT = 3;
          this.sfx.push('snap');
        },
      });
    }
    for (const id in this.psd) {
      if (this.psd[id].state !== 'fault') continue;
      const st = NET.st(id);
      out.push({
        kind: 'psd', x: st.x, y: st.y,
        exec: () => {
          this.psd[id] = { state: 'repair', t: 0 };
          this.sfx.push('snap');
        },
      });
    }
    if (this.feat.points) {
      for (const p of NET.points) {
        if (!this.ptsOn(p)) continue;
        out.push({
          kind: 'points', x: p.x, y: p.y,
          exec: () => {
            p.set = p.set ? 0 : 1;
            this.sfx.push('snap');
          },
        });
      }
    }
    return out;
  }

  depotReady(line: Line): DepotTrain[] {
    return this.depot.filter((d) => d.line === line && !d.out && d.readyAt <= this.t);
  }

  // ------------------------------------------------------------ main step

  /** trains out on the line (everything except spares stabled in the depot or a siding) */
  get running(): number {
    let n = 0;
    for (const tr of this.trains) if (tr.state !== 'parked' && tr.mission !== 'npc') n++;
    return n;
  }

  /** Passenger sentiment, from platform crowding, packed trains and unresolved incidents. */
  private feel(dt: number) {
    let plats = 0;
    let fill = 0;
    let worst = 0;
    let worstName = '';
    let overs = 0;
    for (const s of NET.stations) {
      for (const ln of ['A', 'T'] as const) {
        if (s.rate[ln] <= 0) continue;
        for (const d of [0, 1] as const) {
          if (d === 0 ? s.up[ln] <= 0 : s.up[ln] >= 1) continue;
          if (this.isSuspended(s.id, ln, d)) continue;
          const f = this.crowd[s.id][ln][d] / platCap(s, ln);
          plats++;
          fill += Math.min(1, f);
          if (f > 1) overs++;
          if (f > worst) {
            worst = f;
            worstName = s.name;
          }
        }
      }
    }
    let packed = 0;
    let serving = 0;
    let trouble = 0;
    for (const tr of this.trains) {
      if (tr.fault === 1 || tr.alarm === 1) trouble++;
      if (tr.mission !== 'service' || tr.empty) continue;
      serving++;
      packed += Math.max(0, tr.load / tr.cap - 0.75) / 0.25;
    }
    for (const id in this.psd) if (this.psd[id].state === 'fault') trouble++;
    const avg = plats ? fill / plats : 0;
    const crush = serving ? packed / serving : 0;
    const target = Math.max(0, 100 - 45 * Math.min(1, overs / 4) - 30 * avg - 20 * crush - 14 * Math.min(3, trouble));
    this.mood.value += (target - this.mood.value) * Math.min(1, dt / 4);
    this.mood.text =
      overs > 0 ? `${worstName}月台迫爆，乘客鼓譟`
      : trouble > 0 ? '列車受阻，乘客開始不耐煩'
      : crush > 0.4 ? '車廂太迫，有人上唔到車'
      : avg > 0.45 ? '等車時間偏長，月台漸多人'
      : this.running === 0 ? '未有列車服務'
      : avg < 0.2 ? '班次暢順，乘客滿意' : '服務大致正常';
  }

  get score(): number {
    return Math.max(0, Math.round(this.delivered - this.penalty)) * PAX;
  }

  get stars(): number {
    const s = this.score;
    const [a, b, c] = this.level.stars;
    if (this.level.special === 'misroute' && this.misroutes > 0 && s >= c) return 2;
    return s >= c ? 3 : s >= b ? 2 : s >= a ? 1 : 0;
  }

  step(dt: number) {
    // small vehicles carry few passengers: penalties and running cost are scaled to match
    const PS = NET.info.penScale ?? 1;
    if (this.done) return;
    this.t += dt;
    while (this.events.length && this.events[0].t <= this.t) this.events.shift()!.fn();

    // passengers arriving on platforms
    const day = this.tod();
    const mul = this.level.demand(this.t) * day.vol;
    for (const s of NET.stations) {
      const c = this.crowd[s.id];
      const zn = NET.info.zone(s.id);
      const where = zn === 'city' ? day.city : zn === 'flat' ? 1 : day.home;
      const m = mul * this.rateMul[s.id] * where;
      for (const ln of ['A', 'T'] as const) {
        const n = s.rate[ln] * m * dt;
        // the tide: in the morning more people head for the city, in the evening more head out
        const up = s.up[ln] <= 0 || s.up[ln] >= 1 ? s.up[ln] : Math.max(0.05, Math.min(0.95, s.up[ln] + day.lean));
        c[ln][0] += n * up * (this.isSuspended(s.id, ln, 0) ? 0.35 : 1);
        c[ln][1] += n * (1 - up) * (this.isSuspended(s.id, ln, 1) ? 0.35 : 1);
      }
    }
    for (let i = this.surges.length - 1; i >= 0; i--) {
      const g = this.surges[i];
      this.crowd[g.st][g.line][g.dir] += g.rate * dt;
      if (this.t >= g.until) this.surges.splice(i, 1);
    }
    for (const s of NET.stations) {
      for (const ln of ['A', 'T'] as const) {
        const cap = platCap(s, ln);
        const c = this.crowd[s.id][ln];
        for (const d of [0, 1] as const) {
          if (c[d] > cap * 10) c[d] = cap * 10;
          const ov = c[d] > cap && !this.isSuspended(s.id, ln, d);
          this.over[s.id][ln][d] = ov;
          if (!ov) continue;
          this.pen.over += 3 * PS * dt;
          const k = s.id + ln + d;
          if (!this.overAlertAt[k] || this.t - this.overAlertAt[k] > 30) {
            this.overAlertAt[k] = this.t;
            this.alert(`${s.name}站月台迫爆！`, 'warn');
          }
        }
      }
    }

    this.rebuildOcc();
    for (const tr of this.trains) if (!tr.gone) this.stepTrain(tr, dt);
    if (this.trains.some((t) => t.gone)) this.trains = this.trains.filter((t) => !t.gone);
    this.rebuildOcc();
    if (this.pending.length) this.spawnPending();
    if (NET.info.npc) this.spawnNpc(dt);
    for (const tr of this.trains) this.pose(tr);

    this.stepDRL(dt);

    // incident timers & penalties
    for (const id in this.psd) {
      const p = this.psd[id];
      p.t += dt;
      if (p.state === 'repair' && p.t >= 9) {
        delete this.psd[id];
        this.alert(`${NET.st(id).name}站幕門修復`, 'good');
      }
    }
    const prio = this.level.prio ?? 0.5;
    for (const tr of this.trains) {
      if (tr.blockedT > 1.2) this.pen.prio += prio * dt;
      if (tr.alarm === 1 && tr.state === 'dwell') this.pen.incident += 1.5 * PS * dt;
      if (tr.fault === 1 && tr.mission !== 'clear') this.pen.incident += 1.2 * PS * dt;
    }
    // every train out on the line costs money to run, whether or not it is carrying anyone
    // a vehicle costs much the same to run whatever its size, so the cost is scaled less
    this.pen.cost += this.running * RUN_COST * Math.min(1, PS * 2.2) * dt;
    this.penalty = this.pen.over + this.pen.prio + this.pen.incident + this.pen.misroute + this.pen.cost;
    this.feel(dt);
    while (this.incoming.length && this.incoming[0].at <= this.t) this.incoming.shift();

    this.hintT -= dt;
    if (this.level.hint && this.hintT <= 0) {
      this.hintT = 0.4;
      this.hint = this.level.hint(this);
    }

    if (this.t >= this.dur) {
      this.done = true;
      this.hint = null;
    }
  }
}
