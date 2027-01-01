// The airfield for the ground position: a directed graph of one-way taxi lanes, stands and
// runways. Schematic — drawn to fit an upright phone, with lanes and aircraft larger than
// life. u runs along the runways (towards the 07 end-of-roll, east), v across them (north).
// Aircraft land and take off towards +u, so departures queue at the west end and arrivals
// turn off in the east; every lane is one-way and the graph has no cycles, so traffic can
// queue but never lock up.

import { Poly, Pt, bezier } from '../game/geom';

export interface FNode { id: string; x: number; y: number; ins: FEdge[]; outs: FEdge[]; token: unknown }
export interface FEdge {
  id: number;
  name: string;
  from: FNode;
  to: FNode;
  poly: Poly;
  len: number;
  kind: 'taxi' | 'exit' | 'spur';
  occ: { ac: unknown; lo: number; hi: number }[];
  cost: number;
}
export interface Stand { id: string; group: string; spur: FEdge; lane: FEdge; x: number; y: number; h: number; ac: unknown }
export interface Group { id: string; name: string; x: number; y: number; cargo: boolean; big: boolean; remote: boolean; stands: Stand[] }

/** world = (u, -v): x along the runways, y down. */
export const W = (u: number, v: number): Pt => ({ x: u, y: -v });
export const RWV = [2.25, 1.12, -1.85]; // north, centre, south
export const RW0 = -3.6; // west end
export const RW1 = 3.3; // east end
const LN = 1.86, LC1 = 0.74, LC2 = 0.42, LS2 = -1.15, LS1 = -1.48, LG = -2.22;

function build() {
  const nodes = new Map<string, FNode>();
  const edges: FEdge[] = [];
  const nd = (id: string, u: number, v: number): FNode => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, ...W(u, v), ins: [], outs: [], token: null };
      nodes.set(id, n);
    }
    return n;
  };
  const N = (id: string) => {
    const n = nodes.get(id);
    if (!n) throw new Error('node ' + id);
    return n;
  };
  const add = (name: string, a: FNode, b: FNode, pts: Pt[], kind: FEdge['kind'] = 'taxi', cost = 1): FEdge => {
    const poly = new Poly(pts);
    const e: FEdge = { id: edges.length, name, from: a, to: b, poly, len: poly.len, kind, occ: [], cost };
    edges.push(e);
    a.outs.push(e);
    b.ins.push(e);
    return e;
  };
  /** Curve leaving a in direction da and reaching b in direction db (unit-ish u,v vectors). */
  const curve = (name: string, a: FNode, da: [number, number], b: FNode, db: [number, number], kind: FEdge['kind'] = 'taxi', k = 0.5, cost = 1) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y) * k;
    return add(name, a, b, bezier(a, { x: a.x + da[0] * d, y: a.y - da[1] * d }, { x: b.x - db[0] * d, y: b.y + db[1] * d }, b, 18), kind, cost);
  };
  /** A straight lane through nodes at the given u, in order. */
  const lane = (p: string, v: number, us: number[], cost = 1) => {
    let prev: FNode | null = null;
    for (const u of us) {
      const n = nd(`${p}${u}`, u, v);
      if (prev) add(`${p}${prev.x.toFixed(2)}>${u}`, prev, n, [{ x: prev.x, y: prev.y }, { x: n.x, y: n.y }], 'taxi', cost);
      prev = n;
    }
  };
  const Wd: [number, number] = [-1, 0], Ed: [number, number] = [1, 0], Nd: [number, number] = [0, 1], Sd: [number, number] = [0, -1];

  const T1 = [2.7, 2.3, 1.9, 1.5, 1.1, 0.7];
  const MID = [-1.33, -1.73, -2.13];
  const REM = [-2.65, -3.05];
  const sp = (u: number) => Math.round((u + 0.28) * 100) / 100;

  // north taxiway, and the way round the end of the centre runway
  lane('LN', LN, [1.95, 2.95, 3.4]);
  nd('E1', 3.85, 1.3);
  curve('wrap', N('LN3.4'), Ed, N('E1'), Sd, 'taxi', 0.55);
  // centre corridor, both lanes westbound: LC1 is the way to the runway, LC2 serves the stands
  lane('LC1_', LC1, [3.35, 0.2, -0.1, -2.35, -3.35, -3.75]);
  lane('LC2_', LC2, [3.35, ...T1.map(sp), 0.62, 0.1, -0.4, -0.93, ...MID.map(sp), -2.1, ...REM.map(sp), -3.0], 1.05);
  curve('E1a', N('E1'), Sd, N('LC1_3.35'), Wd);
  curve('E1b', N('E1'), Sd, N('LC2_3.35'), Wd);
  curve('k1', N('LC2_0.62'), Wd, N('LC1_0.2'), Wd);
  curve('k2', N('LC1_-0.1'), Wd, N('LC2_-0.4'), Wd);
  curve('k3', N('LC2_-2.1'), Wd, N('LC1_-2.35'), Wd);
  curve('k4', N('LC2_-3'), Wd, N('LC1_-3.35'), Wd);
  // south corridor: LS1 eastbound from the exits, round into LS2 westbound past the stands
  lane('LS1_', LS1, [0.1, 1.95, 2.95, 3.12]);
  lane('LS2_', LS2, [3.12, ...T1.map(sp), -0.2, -0.42, -0.68, ...MID.map(sp), ...REM.map(sp), -2.95], 1);
  curve('uturn', N('LS1_3.12'), Ed, N('LS2_3.12'), Wd, 'taxi', 1.5);
  nd('HS0', -3.35, LS1);
  curve('toS', N('LS2_-2.95'), Wd, N('HS0'), Wd);
  nd('HS', -3.75, LS1);
  add('holdS', N('HS0'), N('HS'), [W(-3.35, LS1), W(-3.75, LS1)]);
  // links between the corridors, between Terminal 1 and the midfield concourse
  nd('SL1', -0.2, -0.75);
  nd('SL0', -0.2, 0.05);
  curve('sl0', N('LC2_0.1'), Wd, N('SL0'), Sd);
  add('sl1', N('SL0'), N('SL1'), [W(-0.2, 0.05), W(-0.2, -0.75)]);
  add('sl2', N('SL1'), N('LS2_-0.2'), [W(-0.2, -0.75), W(-0.2, LS2)]);
  curve('sl3', N('LS2_-0.2'), Sd, N('LS1_0.1'), Ed);
  curve('sl4', N('SL1'), Sd, N('LS2_-0.68'), Wd);
  nd('NL0', -0.68, -0.75);
  nd('NL1', -0.68, 0.02);
  curve('nl0', N('LS2_-0.42'), Wd, N('NL0'), Nd);
  add('nl1', N('NL0'), N('NL1'), [W(-0.68, -0.75), W(-0.68, 0.02)]);
  curve('nl2', N('NL1'), Nd, N('LC2_-0.93'), Wd);
  // cargo apron south of the south runway
  lane('LG_', LG, [3.1, ...T1.map(sp), -3.35, -3.75]);

  // ---------------------------------------------------------------- runway exits
  const exits: { rw: number; u: number; edge: FEdge; cargo: boolean }[] = [];
  const exit = (rw: number, u: number, to: string, cargo = false) => {
    const a = nd(`X${rw}_${u}`, u, RWV[rw]);
    exits.push({ rw, u, cargo, edge: curve(`x${rw}_${u}`, a, Ed, N(to), Ed, 'exit', 0.45) });
  };
  exit(0, 1.15, 'LN1.95');
  exit(0, 2.15, 'LN2.95');
  exit(2, 1.15, 'LS1_1.95');
  exit(2, 2.15, 'LS1_2.95');
  {
    const a = nd('X2_c', 3.1, RWV[2]);
    exits.push({ rw: 2, u: 3.1, cargo: true, edge: curve('x2_c', a, Ed, N('LG_3.1'), Wd, 'exit', 1.5) });
  }

  // ---------------------------------------------------------------- stands
  const groups: Group[] = [];
  const stands: Stand[] = [];
  const group = (id: string, name: string, u: number, v: number, o: Partial<Group>, list: [string, number, number, number][]) => {
    const g: Group = { id, name, ...W(u, v), cargo: false, big: true, remote: false, stands: [], ...o };
    for (const [laneId, lv, us, dirV] of list) {
      const n = N(`${laneId}${sp(us)}`);
      const end = nd(`G_${id}_${us}_${dirV}`, us, lv + dirV * 0.5);
      const spur = curve(`s_${id}_${us}_${dirV}`, n, Wd, end, [0, dirV], 'spur', 0.62);
      const s: Stand = { id: end.id, group: id, spur, lane: n.ins[0], x: end.x, y: end.y, h: Math.atan2(-dirV, 0), ac: null };
      g.stands.push(s);
      stands.push(s);
    }
    groups.push(g);
  };
  group('T1N', '一號客運大樓 北', 2.35, 0.1, {}, T1.map((u) => ['LC2_', LC2, u, -1]));
  group('T1S', '一號客運大樓 南', 1.25, -0.85, {}, T1.map((u) => ['LS2_', LS2, u, 1]));
  group('MID', '中場客運廊', -1.73, -0.36, {}, [...MID.map((u): [string, number, number, number] => ['LC2_', LC2, u, -1]), ...MID.map((u): [string, number, number, number] => ['LS2_', LS2, u, 1])]);
  group('REM', '外圍機坪', -2.85, -0.36, { remote: true, big: false }, [...REM.map((u): [string, number, number, number] => ['LC2_', LC2, u, -1]), ...REM.map((u): [string, number, number, number] => ['LS2_', LS2, u, 1])]);
  group('CGO', '貨運站', 1.7, -2.85, { cargo: true }, T1.map((u) => ['LG_', LG, u, -1]));

  // ---------------------------------------------------------------- runway entries (holding point → line-up → roll)
  const entry = (rw: number, hold: string, pts: Pt[]) => ({ rw, node: N(hold), poly: new Poly([...pts, ...Array.from({ length: 40 }, (_, i) => W(RW0 + 0.1 + (i + 1) * 0.24, RWV[rw]))]) });
  const semi = (v0: number, v1: number): Pt[] => {
    const r = (v1 - v0) / 2;
    const out: Pt[] = [];
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI;
      out.push(W(-3.75 - Math.sin(a) * Math.abs(r) * 1.05, v0 + r * (1 - Math.cos(a))));
    }
    return out;
  };
  const entries = [
    entry(1, 'LC1_-3.75', semi(LC1, RWV[1])),
    entry(2, 'HS', semi(LS1, RWV[2])),
    entry(2, 'LG_-3.75', semi(LG, RWV[2])),
  ];
  return { nodes, edges, groups, stands, exits, entries };
}

export const FIELD = build();
export type Field = typeof FIELD;
export const LANES = { LN, LC1, LC2, LS1, LS2, LG };
