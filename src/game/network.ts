// Track network: a directed graph of smooth track edges following the real
// Airport Express / Tung Chung Line configuration.
//
//   HOK ═ shared 2-track tunnel ═ KOW ═ 4-track corridor ═ TSY ═ shared 2-track
//   Lantau Link ═ SUN ═ (SHD depot) ═ Tai Ho split ─ AEL: AIR → AWE
//                                                    └ TCL: TUC
//
// Lanes are lateral offsets from a centre-line. "DN" = away from Hong Kong
// (increasing chainage), "UP" = towards Hong Kong. Trains run on the left.

import { Pt, Poly, spline } from './geom';
import { ll } from './mapdata';

export * from './netkit';
import { U, PL, kit, Line, Edge, Station, Node, Signal, Points, Sets, NetId } from './netkit';
import { buildEAL } from './network-eal';
import { buildTKL } from './network-tkl';
import { buildLRT } from './network-lrt';
import { MapDef, TCL_MAP } from './mapdata';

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

function build(): Net {
  const mcl = buildCL(M_WP);
  const M = mcl.poly;
  const cm = mcl.marks;
  const cJ = cm.J;
  const bcl = buildCL(B_WP, M.at(cJ - 0.9));
  const B = bcl.poly;
  const cb = bcl.marks;
  const K = kit({ M, B }, (cl, c) => (cl === 'B' && Math.abs(c) < 1e-6 ? ['M', cJ] : null));
  const { nodes, edges, byName, stations, stMap, sets, node, curve, seg, conn, addSt, run, terminus, E, setBlock, signals, sig, pts, points, splitHead, laneAt } = K;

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
  K.centreSiding('SID', 'M', a1, sd0, sd1, a2);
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
  // AsiaWorld-Expo has a single platform
  terminus('AWE', 'B', bW, 1, U, -U, 'A', undefined, true);

  // ---------------------------------------------------------- finishing
  // Single-line working sections (direction-exclusive).
  setBlock('SL_BR', ['UP6']); // UP track over the bridges, c2 → c1b

  // inbound outer track from Lai King's crossover into Tsing Yi's platform; a wrong-line train
  // regains its own track over the crossover just beyond that platform
  setBlock('SL_LAK', ['TU2', 'TU_TSY']);

  for (const nd of nodes) nd.junction = nd.edges.length >= 3;
  for (const e of edges) if (e.station) e.station.platforms.push(e);

  sig('TSY_T', 'TD_TSY', '青衣 東涌綫');
  sig('TSY_A', 'AD_TSY', '青衣 機場快綫');
  sig('J_T', 'TUw0', '大蠔 東涌綫');
  sig('J_A', 'BU2', '大蠔 機場快綫');
  sig('KOW_T', 'TU_KOW', '九龍 東涌綫');
  sig('KOW_A', 'AU_KOW', '九龍 機場快綫');
  sig('LAK_T', 'TD_LAK', '荔景 下行');
  sig('TSYW_UP', 'UP6', '青衣西 上行');

  points.push(pts('P_KOW', node('M', U, kf), 'kowDivA', 'TD0'), pts('P_J', node('M', U, cJ), 'BD0', 'TDw'));
  for (const p of points) p.names = ['機場快綫', '東涌綫'];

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
  Object.assign(sets, {
      bridgeDN: names(['DN4']),
      bridgeUP: names(['UP6']),
      windDN: names(['TD12', 'tsyMrgA', 'DN0', 'DN1', 'DN2', 'DN3', 'DN4', 'DN5']),
      windUP: names(['UP4', 'UP5', 'UP6', 'UP7', 'UP8']),
      wrongBridge: names(['UP6']),
      lakDN: names(['TD10']),
      wrongLak: names(['TU2', 'TU_TSY']),
  });

  // ---------------------------------------------------------- reversing crossovers
  // Behind every through station a trailing crossover lets a train that has
  // reversed in the platform regain the correct track for the way back.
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
  K.finish();

  // ---------------------------------------------------------- Disneyland Resort Line
  // A separate automatic shuttle: platform 3 at Sunny Bay faces the Tung Chung-bound
  // platform, then the single track swings south-east to Disneyland Resort at Penny's Bay.
  const drlPts = spline(
    [M.off(s + 0.34, 5 * U), M.off(s - 0.34, 5 * U), M.off(s - 0.95, 5.2 * U), ll(114.0405, 22.33), ll(114.0452, 22.3245),
      ll(114.0468, 22.3185), ll(114.0462, 22.315), ll(114.0458, 22.3122)],
    0.03,
  );
  const drlPoly = new Poly(drlPts.pts);
  const drl = { poly: drlPoly, sun: 0.34, dis: drlPoly.nearest(ll(114.0462, 22.315)), name: '迪士尼', at: 'SUN' };

  const zoneSLBridge = M.off((c1b + c2) / 2, -U);
  const zoneSLLak = M.off((cL2 + t - PL) / 2, -U);
  const link = new Set<Edge>(edges.filter((e) => /^(DN|UP)(\d+a*|_SUN)$/.test(e.name)));
  const info: NetInfo = {
    id: 'tcl', title: '機場快綫＋東涌綫', city: '香港', depotName: '小蠔灣車廠',
    line: {
      A: {
        name: '機場快綫', code: 'A', speed: 0.44, cap: 80, platCap: 55, order: ['HOK', 'KOW', 'TSY', 'AIR', 'AWE'], dn: '機場',
        pos: ['HOK_ap-', 'AD_KOW', 'AD_TSY', 'BD_AIR', 'AWE_ap-', 'BU_AIR', 'AU_TSY', 'AU_KOW'],
        night: { rail: '0,180,192', tone: '#7ff1f7', ring: '127,241,247', fx: '#5fe6ee' },
        day: { rail: '0,146,160', tone: '#007d8a', ring: '0,125,138' },
      },
      T: {
        name: '東涌綫', code: 'T', speed: 0.31, cap: 250, platCap: 80, order: ['HOK', 'KOW', 'OLY', 'NAC', 'LAK', 'TSY', 'SUN', 'TUC'], dn: '東涌',
        pos: ['HOK_dp', 'TD_KOW', 'TD_OLY', 'TD_NAC', 'TD_LAK', 'TD_TSY', 'LD_SUN', 'TUC_ap-', 'LU_SUN', 'TU_TSY', 'TU_LAK', 'TU_NAC', 'TU_OLY', 'TU_KOW'],
        night: { rail: '255,153,51', tone: '#ffcb8a', ring: '255,203,138', fx: '#ffb866' },
        day: { rail: '232,118,8', tone: '#bd5e06', ring: '189,94,6' },
      },
    },
    shared: { night: '226,236,250', day: '52,64,86' },
    spare: 'SID',
    sidings: { SID: { st: 'TSY', label: '青衣折返' } },
    shut: ['bridgeDN', 'bridgeUP'],
    shutDir: 1,
    shutSiding: null,
    eventOnly: [],
    alight: 1.3,
    ends: (serve, heading) => (heading > 0 ? (serve === 'A' ? ['AWE', 'TUC'] : ['TUC', 'AWE']) : ['HOK']),
    exitGoal: (exit, line) => (exit === 'E' ? 'HOK' : line === 'A' ? 'AWE' : 'TUC'),
    exitFor: (st) => (st.c < D0 && st.cl === 'M' ? 'E' : 'W'),
    pool: (_st, serve) => serve,
    zone: (st) => (st === 'HOK' || st === 'KOW' ? 'city' : st === 'AIR' || st === 'AWE' ? 'flat' : 'home'),
    away: (serve, st) => (serve === 'T' ? '東涌' : st === 'AIR' ? '博覽' : '機場'),
    termCost: (e, line) => (e.station!.id === 'HOK' && e.name.endsWith('ap') !== (line === 'A') ? 0.5 : 0),
    slZone: (names) => (names.includes('xL_a') ? zoneSLLak : zoneSLBridge),
    link,
    rot: { portrait: Math.PI / 2, landscape: 0 },
    firstClass: false,
    wrongMsg: (serve) => (serve === 'T' ? '東涌綫誤入機鐵軌！' : '機場快綫誤入東涌綫軌！'),
  };

  return {
    id: 'tcl', map: TCL_MAP, info, M, nodes, edges, stations, signals, points, E, drl,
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
    sets,
    stubs: { E: ['shdE', 'shdE_out', 'shdE_in'], W: ['shdW', 'shdW_out', 'shdW_in'] },
  };
}


export interface LineInfo {
  name: string;
  /** shown on the train instead of its headcode (a route number) */
  tag?: string;
  /** letter that starts this line's headcodes */
  code: string;
  /** km per second at line speed */
  speed: number;
  /** train capacity and comfortable platform load, in units of ten passengers */
  cap: number;
  platCap: number;
  /** stations in order from the city outwards */
  order: string[];
  /** platform edges where the opening fleet is placed ("-" suffix: facing the city) */
  pos: string[];
  /** name of the outer end, for labels */
  dn: string;
  night: { rail: string; tone: string; ring: string; fx: string };
  day: { rail: string; tone: string; ring: string };
}

export interface NetInfo {
  id: NetId;
  /** one fleet with two outer ends: a train in service can be sent to the other end */
  reroute?: boolean;
  /**
   * A circular working: the stations where a vehicle changes route number and carries on round
   * (Light Rail 614P ↔ 615P). Trains never reverse; each track is one-way.
   */
  loop?: string[];
  /** every vehicle is the same: it is drawn in the colour of the route it is working */
  oneFleet?: boolean;
  /** scale of penalties and running cost, for small vehicles that carry few passengers */
  penScale?: number;
  /** train length and number of cars drawn, where not the default */
  trainLen?: number;
  cars?: number;
  /** name of the place a train heads for from a station, where "city / outer end" does not describe it */
  toward?: (st: string, serve: Line, d: 0 | 1) => string;
  /** vehicles of other routes that share the track and cannot be controlled */
  npc?: { code: string; from: string; to: string; every: number }[];
  /** depot exit a train bound for the outer end of its line leaves by (default: the outer one) */
  outExit?: (line: Line) => 'E' | 'W';
  title: string;
  /** name of the city end, for labels */
  city: string;
  depotName: string;
  line: Record<Line, LineInfo>;
  /** colour of track shared by both lines */
  shared: { night: string; day: string };
  /** siding where a spare train stands by */
  spare: string | null;
  /** turnback sidings: the station each belongs to and the label of the order */
  sidings: Record<string, { st: string; label: string }>;
  /** the pair of closures that cuts the line in two */
  shut: [string, string] | null;
  /** heading (1 = away from the city) of a train running into that closure from the open side */
  shutDir: 1 | -1;
  /** where there are several sidings: the one trains turn at while the line is cut */
  shutSiding: string | null;
  /** stations that only open for events (the Racecourse) */
  eventOnly: string[];
  /** how readily passengers get off: the share alighting at a stop is this over the stops left */
  alight: number;
  /** terminus a service train makes for, in order of preference */
  ends: (serve: Line, heading: number) => string[];
  exitGoal: (exit: 'E' | 'W', line: Line) => string;
  /** depot exit that leads towards a station */
  exitFor: (st: Station, d?: 0 | 1) => 'E' | 'W';
  /** which platform crowd a train working a line picks up at a station */
  pool: (st: string, serve: Line) => Line;
  zone: (st: string) => 'city' | 'home' | 'flat';
  away: (serve: Line, st: string) => string;
  termCost: (e: Edge, line: Line) => number;
  slZone: (routeNames: string[]) => Pt;
  /** shared track where line A has priority */
  link: Set<Edge>;
  /** map rotation that fits the line to a phone held upright, and on its side */
  rot: { portrait: number; landscape: number };
  firstClass: boolean;
  wrongMsg: (serve: Line) => string;
}

export interface Net {
  id: NetId;
  map: MapDef;
  info: NetInfo;
  M: Poly;
  nodes: Node[];
  edges: Edge[];
  stations: Station[];
  signals: Signal[];
  points: Points[];
  E: (name: string) => Edge;
  st: (id: string) => Station;
  /** separate automatic shuttle line, if the network has one */
  drl: { poly: Poly; sun: number; dis: number; name: string; at: string } | null;
  /** Sha Tin Racecourse, drawn beside the loop line */
  racecourse?: { c: Pt; ang: number; rx: number; ry: number };
  ch: Record<string, number>;
  yardTracks: Pt[][];
  yardOutline: Pt[];
  shed: Pt[];
  slots: Record<Line, { x: number; y: number; a: number }[]>;
  depotPos: Pt;
  chip: Record<Line, Pt>;
  chipAnchor: Record<Line, Pt>;
  depotLabel: Pt;
  zoneUp: Pt;
  zoneDn: Pt;
  sets: Sets;
  /** depot stubs at either end: [stub, lead out, lead in] */
  stubs: Record<'E' | 'W', [string, string, string]>;
}

export const NETS: Record<NetId, Net> = { tcl: build(), eal: buildEAL(), tkl: buildTKL(), lrt: buildLRT() };
/** The network in play. Importers see the current one (live binding). */
export let NET: Net = NETS.tcl;
export function useNet(id: NetId) {
  NET = NETS[id];
}
