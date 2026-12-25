// Track network: a directed graph of smooth track edges following the real
// Airport Express / Tung Chung Line configuration.
//
//   HOK ═ shared 2-track tunnel ═ KOW ═ 4-track corridor ═ TSY ═ shared 2-track
//   Lantau Link ═ SUN ═ (SHD depot) ═ Tai Ho split ─ AEL: AIR → AWE
//                                                    └ TCL: TUC
//
// Lanes are lateral offsets from a centre-line. "DN" = away from Hong Kong
// (increasing chainage), "UP" = towards Hong Kong. Trains run on the left.

import { Pt, Poly, spline, bezier } from './geom';
import { ll } from './mapdata';

export const U = 0.085; // half the spacing between adjacent tracks (km)
export const PL = 0.31; // half platform length
export const TRAIN_LEN = 0.5;

export type Line = 'A' | 'T';
export type Kind = 'A' | 'T' | 'S' | 'D' | 'X';

export interface Node {
  id: number;
  x: number;
  y: number;
  edges: Edge[];
  junction: boolean;
  token: unknown;
}

export interface Signal {
  id: string;
  edge: Edge;
  x: number;
  y: number;
  tx: number;
  ty: number;
  red: boolean;
  label: string;
}

export interface Points {
  id: string;
  node: Node;
  x: number;
  y: number;
  /** [route to airport (AEL), route to Tung Chung (TCL)] */
  opts: [Edge, Edge];
  set: 0 | 1;
}

export interface Occ {
  train: unknown;
  lo: number;
  hi: number;
}

export interface Edge {
  id: number;
  name: string;
  from: Node;
  to: Node;
  poly: Poly;
  len: number;
  kind: Kind;
  sense: 1 | -1;
  bidir: boolean;
  blocks: string[];
  baseBlocks: string[];
  station: Station | null;
  term: boolean;
  siding: boolean;
  depot: 'E' | 'W' | null;
  closed: boolean;
  flyover: boolean;
  off: number;
  signal: Signal | null;
  /** platform only: the crossover a train takes after reversing here */
  turn: Edge | null;
  occ: Occ[];
  t0: Pt;
  t1: Pt;
  slow: number;
  /** lane pieces only: centre-line and chainage of the from / to ends */
  cl?: 'M' | 'B';
  ca?: number;
  cb?: number;
}

export interface Station {
  id: string;
  name: string;
  cl: 'M' | 'B';
  c: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
  side: 1 | -1;
  offMin: number;
  offMax: number;
  /** lateral extents of the platform markers (one bar per group of adjacent platform tracks) */
  bars: [number, number][];
  platforms: Edge[];
  rate: { A: number; T: number };
  /** share of this station's passengers heading towards Hong Kong (the rest head away) */
  up: { A: number; T: number };
  stop: { A: boolean; T: boolean };
  term: boolean;
}

interface EdgeOpts {
  kind?: Kind;
  bidir?: boolean;
  blocks?: string[];
  station?: string;
  term?: boolean;
  siding?: boolean;
  depot?: 'E' | 'W';
  flyover?: boolean;
}

// ------------------------------------------------------------ centre-lines

const M_WP: [number, number, string?][] = [
  [114.1632, 22.2838],
  [114.1585, 22.285, 'HOK'],
  [114.1538, 22.2872],
  [114.152, 22.292],
  [114.1545, 22.2975],
  [114.1595, 22.3015],
  [114.1614, 22.305, 'KOW'],
  [114.1616, 22.311],
  [114.1604, 22.3172, 'OLY'],
  [114.1578, 22.3228],
  [114.1537, 22.327, 'NAC'],
  [114.148, 22.3312],
  [114.14, 22.3368],
  [114.132, 22.3432],
  [114.1262, 22.3484, 'LAK'],
  [114.1175, 22.354],
  [114.1077, 22.3583, 'TSY'],
  [114.0985, 22.3578],
  [114.089, 22.354],
  [114.081, 22.3516, 'TM1'],
  [114.0765, 22.3514],
  [114.072, 22.3512],
  [114.0675, 22.351, 'TM2'],
  [114.0596, 22.3486, 'KS1'],
  [114.0554, 22.3472, 'KS2'],
  [114.048, 22.344],
  [114.039, 22.3385],
  [114.029, 22.3317, 'SUN'],
  [114.015, 22.3242],
  [114.0, 22.3165],
  [113.985, 22.3095],
  [113.974, 22.3045],
  [113.966, 22.3008, 'J'],
  [113.956, 22.2962],
  [113.947, 22.292],
  [113.9414, 22.2893, 'TUC'],
  [113.9372, 22.2873],
];

const B_WP: [number, number, string?][] = [
  [113.966, 22.3008],
  [113.959, 22.2982],
  [113.9525, 22.2985],
  [113.9468, 22.302],
  [113.942, 22.3075],
  [113.9392, 22.314, 'AIR'],
  [113.9392, 22.32],
  [113.942, 22.325],
  [113.9462, 22.3282, 'AWE'],
  [113.95, 22.3298],
];

function buildCL(wp: [number, number, string?][], pre?: Pt) {
  const pts = wp.map(([lo, la]) => ll(lo, la));
  const sp = spline(pts, 0.03, pre);
  const poly = new Poly(sp.pts);
  const marks: Record<string, number> = {};
  wp.forEach((w, i) => {
    if (w[2]) marks[w[2]] = poly.cum[sp.idx[i]];
  });
  return { poly, marks };
}

function build() {
  const mcl = buildCL(M_WP);
  const M = mcl.poly;
  const cm = mcl.marks;
  const cJ = cm.J;
  const bcl = buildCL(B_WP, M.at(cJ - 0.9));
  const B = bcl.poly;
  const cb = bcl.marks;
  const CL = { M, B };

  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const byName = new Map<string, Edge>();
  const nodeMap = new Map<string, Node>();
  const stations: Station[] = [];
  const stMap = new Map<string, Station>();

  const key = (cl: 'M' | 'B', off: number, c: number) => {
    if (cl === 'B' && Math.abs(c) < 1e-6) return key('M', off, cJ);
    return `${cl}|${off.toFixed(3)}|${c.toFixed(3)}`;
  };
  const node = (cl: 'M' | 'B', off: number, c: number): Node => {
    const k = key(cl, off, c);
    let n = nodeMap.get(k);
    if (!n) {
      const p = cl === 'B' && Math.abs(c) < 1e-6 ? M.off(cJ, off) : CL[cl].off(c, off);
      n = { id: nodes.length, x: p.x, y: p.y, edges: [], junction: false, token: null };
      nodes.push(n);
      nodeMap.set(k, n);
    }
    return n;
  };

  const mkEdge = (name: string, from: Node, to: Node, pts: Pt[], sense: 1 | -1, off: number, o: EdgeOpts): Edge => {
    pts[0] = { x: from.x, y: from.y };
    pts[pts.length - 1] = { x: to.x, y: to.y };
    const poly = new Poly(pts);
    const e: Edge = {
      id: edges.length, name, from, to, poly, len: poly.len,
      kind: o.kind || 'S', sense, bidir: !!o.bidir,
      blocks: (o.blocks || []).slice(), baseBlocks: (o.blocks || []).slice(),
      station: null, term: !!o.term, siding: !!o.siding, depot: o.depot || null,
      closed: false, flyover: !!o.flyover, off, signal: null, turn: null, occ: [],
      t0: poly.tan(0), t1: poly.tan(poly.len), slow: 1,
    };
    if (o.station) e.station = stMap.get(o.station)!;
    edges.push(e);
    byName.set(name, e);
    from.edges.push(e);
    to.edges.push(e);
    return e;
  };

  const seg = (name: string, cl: 'M' | 'B', off: number, c0: number, c1: number, o: EdgeOpts = {}): Edge => {
    const n = Math.max(2, Math.ceil(Math.abs(c1 - c0) / 0.03));
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) pts.push(CL[cl].off(c0 + ((c1 - c0) * i) / n, off));
    const e = mkEdge(name, node(cl, off, c0), node(cl, off, c1), pts, c1 > c0 ? 1 : -1, off, o);
    e.cl = cl;
    e.ca = c0;
    e.cb = c1;
    return e;
  };

  const curve = (cl: 'M' | 'B', o0: number, c0: number, o1: number, c1: number): Pt[] => {
    const s = c1 > c0 ? 1 : -1;
    const p0 = CL[cl].off(c0, o0);
    const p3 = CL[cl].off(c1, o1);
    const t0 = CL[cl].tan(c0);
    const t3 = CL[cl].tan(c1);
    const h = Math.hypot(p3.x - p0.x, p3.y - p0.y) * 0.4;
    return bezier(
      p0,
      { x: p0.x + t0.x * h * s, y: p0.y + t0.y * h * s },
      { x: p3.x - t3.x * h * s, y: p3.y - t3.y * h * s },
      p3,
      Math.max(8, Math.ceil(Math.abs(c1 - c0) / 0.025)),
    );
  };
  const conn = (name: string, cl: 'M' | 'B', o0: number, c0: number, o1: number, c1: number, o: EdgeOpts = {}): Edge =>
    mkEdge(name, node(cl, o0, c0), node(cl, o1, c1), curve(cl, o0, c0, o1, c1), c1 > c0 ? 1 : -1, (o0 + o1) / 2, {
      kind: 'X', ...o,
    });

  // ---------------------------------------------------------- stations
  const addSt = (
    id: string, name: string, cl: 'M' | 'B', c: number, side: 1 | -1, offMax: number,
    rA: number, rT: number, term = false,
  ) => {
    const p = CL[cl].at(c);
    const t = CL[cl].tan(c);
    const s: Station = {
      id, name, cl, c, x: p.x, y: p.y, nx: t.y, ny: -t.x, side, offMin: -offMax, offMax, bars: [],
      platforms: [], rate: { A: rA, T: rT }, up: { A: 0.5, T: 0.5 }, stop: { A: rA > 0, T: rT > 0 }, term,
    };
    stations.push(s);
    stMap.set(id, s);
    return s;
  };

  const h = cm.HOK, k = cm.KOW, o = cm.OLY, n = cm.NAC, l = cm.LAK, t = cm.TSY, s = cm.SUN, z = cm.TUC;
  const bA = cb.AIR, bW = cb.AWE;

  // Demand is in units of 10 passengers a second. The Tung Chung Line carries roughly six
  // times the Airport Express (about 210,000 against 36,000 journeys a day).
  addSt('HOK', '香港', 'M', h, 1, U, 0.5, 1.3, true);
  addSt('KOW', '九龍', 'M', k, -1, 3 * U, 0.35, 0.9);
  addSt('OLY', '奧運', 'M', o, 1, 3 * U, 0, 0.8); // name on the harbour side: Kowloon and Nam Cheong take the other
  addSt('NAC', '南昌', 'M', n, -1, 3 * U, 0, 1.0);
  addSt('LAK', '荔景', 'M', l, -1, 3 * U, 0, 0.7);
  addSt('TSY', '青衣', 'M', t, -1, 3 * U, 0.25, 1.1);
  addSt('SUN', '欣澳', 'M', s, -1, U, 0, 0.5); // interchange for the Disneyland Resort Line (label on the seaward side)
  addSt('TUC', '東涌', 'M', z, 1, U, 0, 1.5, true);
  addSt('AIR', '機場', 'B', bA, 1, U, 0.55, 0);
  addSt('AWE', '博覽館', 'B', bW, 1, U, 0.1, 0, true);
  const UP_SHARE: Record<string, [number, number]> = {
    HOK: [0, 0], KOW: [0.15, 0.2], OLY: [0, 0.3], NAC: [0, 0.45], LAK: [0, 0.6],
    TSY: [0.2, 0.7], SUN: [0, 0.8], TUC: [1, 1], AIR: [0.9, 0], AWE: [1, 1],
  };
  for (const q of stations) q.up = { A: UP_SHARE[q.id][0], T: UP_SHARE[q.id][1] };
  // A misrouted train still serves whatever platform it ends up at.
  stMap.get('TUC')!.stop.A = true;
  stMap.get('AIR')!.stop.T = true;
  stMap.get('AWE')!.stop.T = true;
  stMap.get('SUN')!.stop.A = false;

  /** Run of lane pieces; pieces spanning exactly a platform become station edges. */
  const run = (prefix: string, cl: 'M' | 'B', off: number, cs: number[], kind: Kind, first = 0) => {
    const out: Edge[] = [];
    for (let i = 0; i < cs.length - 1; i++) {
      const mid = (cs[i] + cs[i + 1]) / 2;
      const st = stations.find(
        (q) => q.cl === cl && Math.abs(q.c - mid) < 1e-3 && Math.abs(Math.abs(cs[i + 1] - cs[i]) - 2 * PL) < 1e-3,
      );
      out.push(seg(st ? `${prefix}_${st.id}` : `${prefix}${i + first}`, cl, off, cs[i], cs[i + 1], { kind, station: st?.id }));
    }
    return out;
  };

  /** Two-platform terminus with a scissors crossover in the throat. */
  const terminus = (st: string, cl: 'M' | 'B', c: number, sign: 1 | -1, arrOff: number, depOff: number, kind: Kind, extraOff?: number) => {
    const co = c - sign * 0.85;
    const ci = c - sign * PL;
    const cbuf = c + sign * (PL + 0.02);
    const Bu = `${st}_u`, Bd = `${st}_d`, Bt = `${st}_t`;
    seg(`${st}_at`, cl, arrOff, co, ci, { kind, blocks: [Bu] });
    seg(`${st}_ap`, cl, arrOff, ci, cbuf, { kind, blocks: [Bu], station: st, term: true, bidir: true });
    seg(`${st}_dp`, cl, depOff, cbuf, ci, { kind, blocks: [Bd], station: st, term: true, bidir: true });
    seg(`${st}_dt`, cl, depOff, ci, co, { kind, blocks: [Bt] });
    conn(`${st}_x1`, cl, arrOff, co, depOff, ci, { blocks: [Bt, Bd] });
    conn(`${st}_x2`, cl, arrOff, ci, depOff, co, { blocks: [Bt] });
    if (extraOff !== undefined) {
      // a third platform track outside the departure side, reached across the throat
      const Be = `${st}_e`;
      seg(`${st}_ep`, cl, extraOff, cbuf, ci, { kind, blocks: [Be], station: st, term: true, bidir: true });
      conn(`${st}_x3`, cl, arrOff, co, extraOff, ci, { blocks: [Bt, Be] });
      conn(`${st}_x4`, cl, extraOff, ci, depOff, co, { blocks: [Bt] });
    }
  };

  // ---------------------------------------------------------- key chainages
  const kf = k - 0.8; // Kowloon fan-out (2 → 4 tracks)
  const cL = l + 0.45, cL2 = l + 1.1; // Lai King crossover
  const tm = t + 0.75; // Tsing Yi merge (4 → 2 tracks)
  const a1 = t + 0.85, sd0 = t + 1.15, sd1 = t + 1.75, a2 = t + 2.05; // centre turnback siding
  const c1 = t + 2.15, c1b = t + 2.5; // Tsing Yi scissors
  const c2 = s - 1.25, c2b = s - 0.9; // Sunny Bay scissors
  const D0 = s + 2.5, D1 = s + 5.3; // depot yard
  const eA = s + 1.85, wA = s + 5.95; // depot connections on the main line
  const YO = -4 * U; // depot lead lane

  // ---------------------------------------------------------- Hong Kong end
  // Hong Kong: three platforms — one for the Airport Express, two for the Tung Chung Line
  terminus('HOK', 'M', h, -1, -U, U, 'S', 3 * U);
  stMap.get('HOK')!.offMax = 3 * U;
  byName.get('HOK_ap')!.kind = 'A';
  byName.get('HOK_dp')!.kind = 'T';
  byName.get('HOK_ep')!.kind = 'T';
  seg('DN_tun', 'M', U, h + 0.85, kf, { kind: 'S' });
  seg('UP_tun', 'M', -U, kf, h + 0.85, { kind: 'S' });

  // ---------------------------------------------------------- 4-track corridor
  // The Airport Express keeps to the two centre tracks, straight on from the shared tracks at
  // either end. The Tung Chung Line swings out to the outer tracks, where its platforms are.
  conn('TD0', 'M', U, kf, 3 * U, k - PL, { kind: 'T' });
  run('TD', 'M', 3 * U, [k - PL, k + PL, o - PL, o + PL, n - PL, n + PL, l - PL, l + PL, cL, cL2, t - PL, t + PL], 'T', 1);
  conn('TD12', 'M', 3 * U, t + PL, U, tm, { kind: 'T' });
  conn('TU0', 'M', -U, tm, -3 * U, t + PL, { kind: 'T' });
  run('TU', 'M', -3 * U, [t + PL, t - PL, cL2, cL, l + PL, l - PL, n + PL, n - PL, o + PL, o - PL, k + PL, k - PL], 'T', 1);
  conn('TU12', 'M', -3 * U, k - PL, -U, kf, { kind: 'T' });
  seg('kowDivA', 'M', U, kf, k - PL, { kind: 'A' });
  run('AD', 'M', U, [k - PL, k + PL, t - PL, t + PL], 'A');
  seg('tsyMrgA', 'M', U, t + PL, tm, { kind: 'A' });
  seg('tsyDivA', 'M', -U, tm, t + PL, { kind: 'A' });
  run('AU', 'M', -U, [t + PL, t - PL, k + PL, k - PL], 'A');
  seg('kowMrgA', 'M', -U, k - PL, kf, { kind: 'A' });
  conn('xL_a', 'M', 3 * U, cL, -3 * U, cL2, { blocks: ['SL_LAK'] });

  // ---------------------------------------------------------- Lantau Link
  run('DN', 'M', U, [tm, a1, a2, c1, c1b, c2, c2b, s - PL, s + PL, eA, wA, cJ], 'S');
  run('UP', 'M', -U, [cJ, wA, eA, s + PL, s - PL, c2b, c2, c1b, c1, a2, a1, tm], 'S');
  conn('sE_in', 'M', U, a1, 0, sd0, { blocks: ['SIDB'] });
  conn('sE_out', 'M', 0, sd0, -U, a1);
  seg('SID', 'M', 0, sd0, sd1, { kind: 'X', bidir: true, siding: true, blocks: ['SIDB'] });
  conn('sW_out', 'M', 0, sd1, U, a2);
  conn('sW_in', 'M', -U, a2, 0, sd1, { blocks: ['SIDB'] });
  conn('xT_a', 'M', U, c1, -U, c1b, { blocks: ['SL_BR'] });
  conn('xT_b', 'M', -U, c1, U, c1b);
  conn('xS_a', 'M', U, c2, -U, c2b);
  conn('xS_b', 'M', -U, c2, U, c2b, { blocks: ['SL_BR'] });

  // ---------------------------------------------------------- depot
  seg('shdE', 'M', YO, D0 + 0.7, D0, { kind: 'D', bidir: true, depot: 'E' });
  conn('shdE_out', 'M', YO, D0, -U, eA, { kind: 'D' });
  conn('shdE_in', 'M', U, eA, YO, D0, { kind: 'D', flyover: true });
  seg('shdW', 'M', YO, D1 - 0.7, D1, { kind: 'D', bidir: true, depot: 'W' });
  conn('shdW_out', 'M', YO, D1, U, wA, { kind: 'D', flyover: true });
  conn('shdW_in', 'M', -U, wA, YO, D1, { kind: 'D' });

  // ---------------------------------------------------------- Tung Chung branch
  seg('TDw', 'M', U, cJ, z - 0.85, { kind: 'T' });
  seg('TUw0', 'M', -U, z - 0.85, cJ + 0.4, { kind: 'T' });
  seg('TUw1', 'M', -U, cJ + 0.4, cJ, { kind: 'T' });
  terminus('TUC', 'M', z, 1, U, -U, 'T');

  // ---------------------------------------------------------- Airport branch
  run('BD', 'B', U, [0, bA - PL, bA + PL, bW - 0.85], 'A');
  run('BU', 'B', -U, [bW - 0.85, bA + PL, bA - PL, 0.4, 0], 'A');
  terminus('AWE', 'B', bW, 1, U, -U, 'A');

  // ---------------------------------------------------------- finishing
  const E = (name: string): Edge => {
    const e = byName.get(name);
    if (!e) throw new Error('edge ' + name);
    return e;
  };
  const setBlock = (b: string, names: string[]) => names.forEach((nm) => {
    const e = E(nm);
    e.blocks.push(b);
    e.baseBlocks.push(b);
  });
  // Single-line working sections (direction-exclusive).
  setBlock('SL_BR', ['UP6']); // UP track over the bridges, c2 → c1b

  // inbound outer track from Lai King's crossover into Tsing Yi's platform; a wrong-line train
  // regains its own track over the crossover just beyond that platform
  setBlock('SL_LAK', ['TU2', 'TU_TSY']);

  for (const nd of nodes) nd.junction = nd.edges.length >= 3;
  for (const e of edges) if (e.station) e.station.platforms.push(e);

  // Signals stand at the exit end of an edge (normal direction).
  const signals: Signal[] = [];
  const sig = (id: string, edge: string, label: string) => {
    const e = E(edge);
    const p = e.poly.at(e.len);
    const tn = e.t1;
    const out = (e.off >= 0 ? 1 : -1) * 0.13;
    const sg: Signal = { id, edge: e, x: p.x + tn.y * out, y: p.y - tn.x * out, tx: p.x, ty: p.y, red: false, label };
    e.signal = sg;
    signals.push(sg);
  };
  sig('TSY_T', 'TD_TSY', '青衣 東涌綫');
  sig('TSY_A', 'AD_TSY', '青衣 機場快綫');
  sig('J_T', 'TUw0', '大蠔 東涌綫');
  sig('J_A', 'BU2', '大蠔 機場快綫');
  sig('KOW_T', 'TU_KOW', '九龍 東涌綫');
  sig('KOW_A', 'AU_KOW', '九龍 機場快綫');
  sig('LAK_T', 'TD_LAK', '荔景 下行');
  sig('TSYW_UP', 'UP6', '青衣西 上行');

  // the lever knob stands beside the track so it stays visible and tappable
  const pts = (id: string, nd: Node, a: string, b: string): Points => {
    const tn = E(b).t0;
    return { id, node: nd, x: nd.x + tn.y * 0.46 - tn.x * 0.2, y: nd.y - tn.x * 0.46 - tn.y * 0.2, opts: [E(a), E(b)], set: 0 };
  };
  const points: Points[] = [pts('P_KOW', node('M', U, kf), 'kowDivA', 'TD0'), pts('P_J', node('M', U, cJ), 'BD0', 'TDw')];

  // Decorative stabling tracks + parking slots.
  const yardTracks: Pt[][] = [];
  const slots: { A: { x: number; y: number; a: number }[]; T: { x: number; y: number; a: number }[] } = { A: [], T: [] };
  const lanePts = (off: number, c0: number, c1: number) => {
    const out: Pt[] = [];
    const m = Math.ceil(Math.abs(c1 - c0) / 0.04);
    for (let i = 0; i <= m; i++) out.push(M.off(c0 + ((c1 - c0) * i) / m, off));
    return out;
  };
  yardTracks.push(lanePts(YO, D0, D1));
  for (let i = 1; i <= 5; i++) {
    const off = YO - 1.45 * U * i;
    yardTracks.push([...curve('M', YO, D0 + 0.1, off, D0 + 0.8), ...lanePts(off, D0 + 0.8, D1 - 0.8), ...curve('M', off, D1 - 0.8, YO, D1 - 0.1)]);
    for (let j = 0; j < 3; j++) {
      const c = D0 + 0.8 + 0.22 + j * ((D1 - D0 - 1.6 - 0.44) / 2);
      const p = M.off(c, off);
      const tn = M.tan(c);
      (i <= 2 ? slots.A : slots.T).push({ x: p.x, y: p.y, a: Math.atan2(tn.y, tn.x) });
    }
  }
  const yardOutline: Pt[] = [...lanePts(-2.3 * U, D0 - 0.75, D1 + 0.75), ...lanePts(YO - 1.45 * U * 5 - 1.6 * U, D1 + 0.55, D0 - 0.55)];
  const shed: Pt[] = [...lanePts(YO - 1.45 * U * 0.4, D0 + 1.25, D1 - 1.25), ...lanePts(YO - 1.45 * U * 5.6, D1 - 1.25, D0 + 1.25)];

  const names = (a: string[]) => a.map(E);
  const sets: Record<'bridgeDN' | 'bridgeUP' | 'windDN' | 'windUP' | 'wrongBridge' | 'lakDN' | 'wrongLak', Edge[]> = {
      bridgeDN: names(['DN4']),
      bridgeUP: names(['UP6']),
      windDN: names(['TD12', 'tsyMrgA', 'DN0', 'DN1', 'DN2', 'DN3', 'DN4', 'DN5']),
      windUP: names(['UP4', 'UP5', 'UP6', 'UP7', 'UP8']),
      wrongBridge: names(['UP6']),
      lakDN: names(['TD10']),
      wrongLak: names(['TU2', 'TU_TSY']),
  };

  // ---------------------------------------------------------- reversing crossovers
  // Behind every through station a trailing crossover lets a train that has
  // reversed in the platform regain the correct track for the way back.
  /** Split the first part off a lane piece so a junction can sit at chainage c. */
  const splitCount = new Map<string, number>();
  const splitHead = (e: Edge, cl: 'M' | 'B', off: number, c: number) => {
    const nd = node(cl, off, c);
    const s0 = e.poly.nearest(nd);
    const cum = e.poly.cum;
    const headPts = [...e.poly.pts.filter((_, q) => cum[q] < s0 - 1e-4), { x: nd.x, y: nd.y }];
    const tailPts = [{ x: nd.x, y: nd.y }, ...e.poly.pts.filter((_, q) => cum[q] > s0 + 1e-4)];
    const nth = splitCount.get(e.name) || 0;
    splitCount.set(e.name, nth + 1);
    const head = mkEdge(e.name + String.fromCharCode(97 + nth), e.from, nd, headPts, e.sense, e.off, { kind: e.kind, bidir: e.bidir, blocks: e.baseBlocks });
    head.cl = cl;
    head.ca = e.ca;
    head.cb = c;
    e.ca = c;
    e.from.edges.splice(e.from.edges.indexOf(e), 1);
    e.from = nd;
    nd.edges.push(e);
    e.poly = new Poly(tailPts);
    e.len = e.poly.len;
    e.t0 = e.poly.tan(0);
    e.t1 = e.poly.tan(e.len);
    for (const list of Object.values(sets)) if (list.includes(e)) list.push(head);
    return head;
  };
  /** The lane piece of the main line at a lateral offset that contains chainage c. */
  const laneAt = (off: number, c: number): Edge | undefined =>
    edges.find((e) => e.cl === 'M' && e.ca !== undefined && Math.abs(e.off - off) < 1e-6 &&
      c > Math.min(e.ca, e.cb!) + 1e-6 && c < Math.max(e.ca, e.cb!) - 1e-6);
  /**
   * A Tung Chung Line crossover has to cut across the Airport Express tracks in the middle.
   * Each crossing is locked like a flat junction: the crossover and a short piece of the
   * express track either side of the crossing point share a block, one per express track.
   */
  const guard = (name: string, o0: number, c0: number, o1: number, c1: number) => {
    const x = E(name);
    for (const y of [U, -U]) {
      if (!(Math.min(o0, o1) < y - 1e-6 && y + 1e-6 < Math.max(o0, o1))) continue;
      const f = (o0 - y) / (o0 - o1);
      const cx = c0 + (c1 - c0) * f;
      const blk = `X_${name}_${y > 0 ? 'd' : 'u'}`;
      for (const b of [cx - 0.32, cx + 0.32]) {
        const e = laneAt(y, b);
        if (e && e.kind === 'A' && !e.station) splitHead(e, 'M', y, b);
      }
      for (const e of edges) {
        if (e.cl !== 'M' || e.ca === undefined || e.kind !== 'A' || e.station || Math.abs(e.off - y) > 1e-6) continue;
        const lo = Math.min(e.ca, e.cb!);
        const hi = Math.max(e.ca, e.cb!);
        if (hi <= cx - 0.32 + 1e-6 || lo >= cx + 0.32 - 1e-6) continue;
        e.blocks.push(blk);
        e.baseBlocks.push(blk);
      }
      x.blocks.push(blk);
      x.baseBlocks.push(blk);
    }
  };
  /** Trailing crossovers either side of an outer-platform station on the four-track section. */
  const O = 3 * U;
  const turnOuter = (st: string, c: number, up: string | null, dn: string | null) => {
    if (up) {
      // outbound platform → inbound track behind the station (towards Hong Kong)
      const e = E(up);
      const r = Math.min(0.8, Math.abs(e.cb! - e.ca!) - 0.12);
      splitHead(e, 'M', -O, c - PL - r);
      E(`TD_${st}`).turn = conn(`${st}_rd`, 'M', O, c - PL, -O, c - PL - r);
      guard(`${st}_rd`, O, c - PL, -O, c - PL - r);
    }
    if (dn) {
      const e = E(dn);
      const r = Math.min(0.8, Math.abs(e.cb! - e.ca!) - 0.12);
      splitHead(e, 'M', O, c + PL + r);
      E(`TU_${st}`).turn = conn(`${st}_ru`, 'M', -O, c + PL, O, c + PL + r);
      guard(`${st}_ru`, -O, c + PL, O, c + PL + r);
    }
  };
  guard('xL_a', O, cL, -O, cL2);
  turnOuter('OLY', o, 'TU10', 'TD4');
  turnOuter('NAC', n, 'TU8', 'TD6');
  turnOuter('LAK', l, 'TU6', null);
  turnOuter('KOW', k, null, 'TD2');
  turnOuter('TSY', t, 'TU2', null);
  // Kowloon and Tsing Yi sit at the ends of the four-track section: on that side the
  // crossover runs straight to the shared track where the fan of tracks closes up.
  E('TD_KOW').turn = conn('KOW_rd', 'M', O, k - PL, -U, kf);
  guard('KOW_rd', O, k - PL, -U, kf);
  E('TU_TSY').turn = conn('TSY_ru', 'M', -O, t + PL, U, tm);
  guard('TSY_ru', -O, t + PL, U, tm);
  // Lai King: the outbound side is taken by the existing crossover, so the second one sits beyond it.
  splitHead(E('TD10'), 'M', O, cL2 + 0.3);
  E('TU_LAK').turn = conn('LAK_ru', 'M', -O, l + PL, O, cL2 + 0.3, { blocks: ['XLAK'] });
  guard('LAK_ru', -O, l + PL, O, cL2 + 0.3);
  setBlock('XLAK', ['xL_a']);
  // Airport station has two adjacent tracks only.
  {
    const RX = 0.36;
    splitHead(E('BU2'), 'B', -U, bA - PL - RX);
    E('BD_AIR').turn = conn('AIR_rd', 'B', U, bA - PL, -U, bA - PL - RX);
    splitHead(E('BD2'), 'B', U, bA + PL + RX);
    E('BU_AIR').turn = conn('AIR_ru', 'B', -U, bA + PL, U, bA + PL + RX);
  }

  // ---------------------------------------------------------- Lantau Link capacity
  // Tsing Ma Bridge, the Ma Wan viaduct and Kap Shui Mun Bridge together carry only one train
  // in each direction at a time — the real bottleneck of both lines. The bridge part of each
  // track is split off so the limit covers the structures only, not the approach on Lantau.
  splitHead(E('DN4'), 'M', U, cm.KS2 + 0.3); // DN4a = bridges, DN4 = Lantau approach
  splitHead(E('UP6'), 'M', -U, cm.KS2 + 0.3); // UP6a = Lantau approach, UP6 = bridges
  setBlock('BR_DN', ['DN4a']);
  setBlock('BR_UP', ['UP6']);

  // ---------------------------------------------------------- Sunny Bay passing loops
  // Four tracks, as built: the Tung Chung Line calls at platform loops on the outside
  // while the Airport Express runs straight through on the two centre tracks.
  {
    const sl = s + 0.9; // west end of the loops; the east end shares the scissors node at c2b
    splitHead(E('DN8'), 'M', U, sl);
    splitHead(E('UP2'), 'M', -U, sl);
    conn('sunDivD', 'M', U, c2b, 3 * U, s - PL, { kind: 'T' });
    seg('LD_SUN', 'M', 3 * U, s - PL, s + PL, { kind: 'T', station: 'SUN' });
    conn('sunMrgD', 'M', 3 * U, s + PL, U, sl, { kind: 'T' });
    conn('sunDivU', 'M', -U, sl, -3 * U, s + PL, { kind: 'T' });
    seg('LU_SUN', 'M', -3 * U, s + PL, s - PL, { kind: 'T', station: 'SUN' });
    conn('sunMrgU', 'M', -3 * U, s - PL, -U, c2b, { kind: 'T' });
    // the centre tracks no longer have platforms and belong to the express
    for (const nm of ['DN6', 'DN_SUN', 'DN8a', 'UP2', 'UP_SUN', 'UP4']) {
      const e = E(nm);
      e.kind = 'A';
      e.station = null;
    }
    sets.windUP.push(E('sunMrgU'));
    const st = stMap.get('SUN')!;
    st.offMax = 3 * U;
    st.offMin = -3 * U;
    sig('SUN_UP', 'LU_SUN', '欣澳 東涌綫');
    sig('SUN_A', 'UP4', '欣澳 機場快綫');
  }
  for (const st of stations) st.platforms = [];
  for (const e of edges) if (e.station) e.station.platforms.push(e);
  for (const st of stations) {
    const offs = [...new Set(st.platforms.map((e) => Math.round(e.off * 1000) / 1000))].sort((a, b) => a - b);
    st.bars = [];
    for (const o of offs) {
      const last = st.bars[st.bars.length - 1];
      if (last && o - (last[1] - 0.055) <= 2 * U + 0.005) last[1] = o + 0.055;
      else st.bars.push([o - 0.055, o + 0.055]);
    }
  }
  for (const nd of nodes) nd.junction = nd.edges.length >= 3;

  // ---------------------------------------------------------- Disneyland Resort Line
  // A separate automatic shuttle: platform 3 at Sunny Bay faces the Tung Chung-bound
  // platform, then the single track swings south-east to Disneyland Resort at Penny's Bay.
  const drlPts = spline(
    [M.off(s + 0.34, 5 * U), M.off(s - 0.34, 5 * U), M.off(s - 0.95, 5.2 * U), ll(114.0405, 22.33), ll(114.0452, 22.3245),
      ll(114.0468, 22.3185), ll(114.0462, 22.315), ll(114.0458, 22.3122)],
    0.03,
  );
  const drlPoly = new Poly(drlPts.pts);
  const drl = { poly: drlPoly, sun: 0.34, dis: drlPoly.nearest(ll(114.0462, 22.315)), name: '迪士尼' };

  return {
    M, B, nodes, edges, stations, signals, points, E, drl,
    st: (id: string) => stMap.get(id)!,
    ch: { h, k, o, n, l, t, s, z, cJ, bA, bW, tm, a1, a2, c1, c1b, c2, c2b, D0, D1, eA, wA, cL, cL2, TM1: cm.TM1, TM2: cm.TM2, KS1: cm.KS1, KS2: cm.KS2 },
    yardTracks, yardOutline, shed, slots,
    depotPos: M.off((D0 + D1) / 2, YO - 3.6 * U),
    chip: {
      A: M.off((D0 + D1) / 2 - 1.2, YO - 8.85 * U - 1.3),
      T: M.off((D0 + D1) / 2 + 1.2, YO - 8.85 * U - 1.3),
    },
    chipAnchor: {
      A: M.off((D0 + D1) / 2 - 0.7, YO - 8.85 * U),
      T: M.off((D0 + D1) / 2 + 0.7, YO - 8.85 * U),
    },
    depotLabel: M.off((D0 + D1) / 2, YO - 8.85 * U - 1.3),
    zoneUp: M.off(eA - 0.55, -U),
    zoneDn: M.off(wA + 0.55, U),
    zoneSLBridge: M.off((c1b + c2) / 2, -U),
    zoneSLLak: M.off((cL2 + t - PL) / 2, -U),
    sets,
  };
}

export const NET = build();
export type Net = typeof NET;
