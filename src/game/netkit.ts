// Shared toolkit for building a track network: lanes are lateral offsets from named
// centre-lines; pieces of lane and curved connectors between them form a directed graph.

import { Pt, Poly, bezier } from './geom';

export const U = 0.085; // half the spacing between adjacent tracks (km)
export const PL = 0.31; // half platform length
export const TRAIN_LEN = 0.5;
/** The playable networks. */
export type NetId = 'tcl' | 'eal' | 'tkl' | 'lrt';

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
  /** [route for line A, route for line T] — or, for free points, two routes either line may take */
  opts: [Edge, Edge];
  set: 0 | 1;
  /** position the lever starts in */
  def: 0 | 1;
  /** free points: neither position is wrong for any train (e.g. via Fo Tan or via Racecourse) */
  free: boolean;
  /** names of the two positions, shown when the lever is thrown */
  names: [string, string];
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
  /** one of several platform tracks for the same direction: an approaching train picks a free one */
  alt: boolean;
  t0: Pt;
  t1: Pt;
  slow: number;
  /** lane pieces only: centre-line and chainage of the from / to ends */
  cl?: string;
  ca?: number;
  cb?: number;
}

export interface Station {
  id: string;
  name: string;
  cl: string;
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
  /** extra-large platforms (an event station): multiplies the comfortable platform load */
  big?: number;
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

export type Sets = Record<string, Edge[]>;

/**
 * @param CL    centre-lines by name
 * @param alias where one centre-line starts or ends on another: maps (line, chainage) to the
 *              (line, chainage) it coincides with, so both share the same nodes there
 */
export function kit(
  CL: Record<string, Poly>,
  alias: (cl: string, c: number) => [string, number] | null,
  opt: { pl?: number } = {},
) {
  /** half platform length on this network */
  const PLk = opt.pl ?? PL;
  const sets: Sets = {};
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const byName = new Map<string, Edge>();
  const nodeMap = new Map<string, Node>();
  const stations: Station[] = [];
  const stMap = new Map<string, Station>();

  const key = (cl: string, off: number, c: number): string => {
    const a = alias(cl, c);
    if (a) return key(a[0], off, a[1]);
    return `${cl}|${off.toFixed(3)}|${c.toFixed(3)}`;
  };
  const hasNode = (cl: string, off: number, c: number) => nodeMap.has(key(cl, off, c));
  const node = (cl: string, off: number, c: number): Node => {
    const k = key(cl, off, c);
    let n = nodeMap.get(k);
    if (!n) {
      const a = alias(cl, c);
      const p = a ? CL[a[0]].off(a[1], off) : CL[cl].off(c, off);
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
      closed: false, flyover: !!o.flyover, off, signal: null, turn: null, occ: [], alt: false,
      t0: poly.tan(0), t1: poly.tan(poly.len), slow: 1,
    };
    if (o.station) e.station = stMap.get(o.station)!;
    edges.push(e);
    byName.set(name, e);
    from.edges.push(e);
    to.edges.push(e);
    return e;
  };

  const seg = (name: string, cl: string, off: number, c0: number, c1: number, o: EdgeOpts = {}): Edge => {
    const n = Math.max(2, Math.ceil(Math.abs(c1 - c0) / 0.03));
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) pts.push(CL[cl].off(c0 + ((c1 - c0) * i) / n, off));
    const e = mkEdge(name, node(cl, off, c0), node(cl, off, c1), pts, c1 > c0 ? 1 : -1, off, o);
    e.cl = cl;
    e.ca = c0;
    e.cb = c1;
    return e;
  };

  const curve = (cl: string, o0: number, c0: number, o1: number, c1: number): Pt[] => {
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
  const conn = (name: string, cl: string, o0: number, c0: number, o1: number, c1: number, o: EdgeOpts = {}): Edge =>
    mkEdge(name, node(cl, o0, c0), node(cl, o1, c1), curve(cl, o0, c0, o1, c1), c1 > c0 ? 1 : -1, (o0 + o1) / 2, {
      kind: 'X', ...o,
    });

  // ---------------------------------------------------------- stations
  const addSt = (
    id: string, name: string, cl: string, c: number, side: 1 | -1, offMax: number,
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

  /** Run of lane pieces; pieces spanning exactly a platform become station edges. */
  const run = (prefix: string, cl: string, off: number, cs: number[], kind: Kind, first = 0) => {
    const out: Edge[] = [];
    for (let i = 0; i < cs.length - 1; i++) {
      const mid = (cs[i] + cs[i + 1]) / 2;
      const st = stations.find(
        (q) => q.cl === cl && Math.abs(q.c - mid) < 1e-3 && Math.abs(Math.abs(cs[i + 1] - cs[i]) - 2 * PLk) < 1e-3,
      );
      out.push(seg(st ? `${prefix}_${st.id}` : `${prefix}${i + first}`, cl, off, cs[i], cs[i + 1], { kind, station: st?.id }));
    }
    return out;
  };

  /** Two-platform terminus with a scissors crossover in the throat. */
  const terminus = (
    st: string, cl: string, c: number, sign: 1 | -1, arrOff: number, depOff: number, kind: Kind, extraOff?: number, single = false,
  ) => {
    const co = c - sign * 0.85;
    const ci = c - sign * PLk;
    const cbuf = c + sign * (PLk + 0.02);
    const Bu = `${st}_u`, Bd = `${st}_d`, Bt = `${st}_t`;
    seg(`${st}_at`, cl, arrOff, co, ci, { kind, blocks: [Bu] });
    seg(`${st}_ap`, cl, arrOff, ci, cbuf, { kind, blocks: [Bu], station: st, term: true, bidir: true });
    if (single) {
      // one platform only: a train comes in, turns round and leaves over the crossover to the
      // other track; the next one waits outside until it has gone
      conn(`${st}_x2`, cl, arrOff, ci, depOff, co, { blocks: [Bu] });
      return;
    }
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
  // the lever knob stands beside the track so it stays visible and tappable
  const pts = (id: string, nd: Node, a: string, b: string): Points => {
    const tn = E(b).t0;
    return { id, node: nd, x: nd.x + tn.y * 0.46 - tn.x * 0.2, y: nd.y - tn.x * 0.46 - tn.y * 0.2, opts: [E(a), E(b)], set: 0, def: 1, free: false, names: ['', ''] };
  };
  const points: Points[] = [];

  /** Split the first part off a lane piece so a junction can sit at chainage c. */
  const splitCount = new Map<string, number>();
  const splitHead = (e: Edge, cl: string, off: number, c: number) => {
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
  const laneAt = (off: number, c: number, cl = 'M'): Edge | undefined =>
    edges.find((e) => e.cl === cl && e.ca !== undefined && Math.abs(e.off - off) < 1e-6 &&
      c > Math.min(e.ca, e.cb!) + 1e-6 && c < Math.max(e.ca, e.cb!) - 1e-6);

  /**
   * Reversing crossovers either side of a plain two-track station: a train that has
   * reversed in the platform regains the correct track for the way back.
   */
  const turn2 = (st: string, cl: string, c: number, dn: Edge | null, up: Edge | null, rx = 0.36, o = U) => {
    const at = (off: number, cc: number) => {
      const e = laneAt(off, cc, cl);
      if (e) splitHead(e, cl, off, cc);
      return !!e || hasNode(cl, off, cc);
    };
    if (dn && at(-o, c - PLk - rx)) dn.turn = conn(`${st}_rd`, cl, o, c - PLk, -o, c - PLk - rx);
    if (up && at(o, c + PLk + rx)) up.turn = conn(`${st}_ru`, cl, -o, c + PLk, o, c + PLk + rx);
  };

  /** A turnback siding between the running lines, entered and left from either end. */
  const centreSiding = (name: string, cl: string, a1: number, sd0: number, sd1: number, a2: number) => {
    const blk = `${name}B`;
    conn(`${name}E_in`, cl, U, a1, 0, sd0, { blocks: [blk] });
    conn(`${name}E_out`, cl, 0, sd0, -U, a1);
    const sid = seg(name, cl, 0, sd0, sd1, { kind: 'X', bidir: true, siding: true, blocks: [blk] });
    conn(`${name}W_out`, cl, 0, sd1, U, a2);
    conn(`${name}W_in`, cl, -U, a2, 0, sd1, { blocks: [blk] });
    return sid;
  };

  /** Platforms, platform markers and junction flags, once all track is laid. */
  const finish = () => {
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
      // several platform tracks for one direction: trains choose between them on the approach
      if (!st.term) {
        for (const s of [1, -1]) {
          const same = st.platforms.filter((e) => e.sense === s && !e.siding);
          if (same.length > 1) for (const e of same) e.alt = true;
        }
      }
    }
    for (const nd of nodes) nd.junction = nd.edges.length >= 3;
  };

  return {
    CL, sets, nodes, edges, byName, stations, stMap, signals, points,
    node, hasNode, mkEdge, seg, curve, conn, addSt, run, terminus, E, setBlock, sig, pts,
    splitHead, laneAt, turn2, centreSiding, finish,
  };
}

export type Kit = ReturnType<typeof kit>;
