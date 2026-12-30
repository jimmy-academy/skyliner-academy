// Tseung Kwan O Line: North Point to Po Lam, with the branch to LOHAS Park.
//
//   NOP ═ QUB ═ Eastern Harbour Crossing ═ YAT ═ (turnback siding) ═ TIK ═ TKO ═╦═ HAH ═ POA
//                                                                                ╚═ depot ═ LHP
//
// "DN" = eastbound, away from North Point. Line T runs to Po Lam and line A to LOHAS Park;
// passengers at the shared stations take whichever train comes. Tseung Kwan O depot lies
// beside the LOHAS Park branch. The whole area is drawn magnified (see mapdata-tkl.ts).

import { Pt, Poly, spline } from './geom';
import { TKL_MAP, tklP } from './mapdata-tkl';
import { U, PL, kit, Edge, Line } from './netkit';
import type { Net, NetInfo } from './network';

type WP = [number, number, string?];

const M_WP: WP[] = [
  [114.1968, 22.2913],
  [114.2005, 22.2912, 'NOP'],
  [114.205, 22.2896],
  [114.2095, 22.288, 'QUB'],
  [114.215, 22.2885],
  [114.223, 22.2925],
  [114.231, 22.2962],
  [114.237, 22.298, 'YAT'],
  [114.242, 22.3002],
  [114.2475, 22.303],
  [114.2526, 22.3045, 'TIK'],
  [114.2565, 22.306],
  [114.26, 22.3075, 'TKO'],
  [114.2628, 22.3092, 'J'],
  [114.2646, 22.312],
  [114.2648, 22.3158, 'HAH'],
  [114.263, 22.3195],
  [114.2585, 22.3225, 'POA'],
  [114.256, 22.3236],
];

// (the first two points are added in code: the junction, and a point straight on from it,
// so the branch leaves exactly along the main line before curving away)
const B_WP: WP[] = [
  [114.2672, 22.3096],
  [114.2692, 22.3062],
  [114.27, 22.302],
  [114.2704, 22.2985],
  [114.2705, 22.2955, 'LHP'],
  [114.2705, 22.2936],
];

function buildCL(wp: WP[], pre?: Pt) {
  const pts = wp.map(([lo, la]) => tklP(lo, la));
  const sp = spline(pts, 0.03, pre);
  const poly = new Poly(sp.pts);
  const marks: Record<string, number> = {};
  wp.forEach((w, i) => {
    if (w[2]) marks[w[2]] = poly.cum[sp.idx[i]];
  });
  return { poly, marks };
}

export function buildTKL(): Net {
  const mcl = buildCL(M_WP);
  const M = mcl.poly;
  const cm = mcl.marks;
  const nop = cm.NOP, qub = cm.QUB, yat = cm.YAT, tik = cm.TIK, tko = cm.TKO, hah = cm.HAH, poa = cm.POA, cJ = cm.J;
  const jp = M.at(cJ);
  const jt = M.tan(cJ);
  const bpts = [jp, { x: jp.x + jt.x * 0.45, y: jp.y + jt.y * 0.45 }, ...B_WP.map(([lo, la]) => tklP(lo, la))];
  const bsp = spline(bpts, 0.03, { x: jp.x - jt.x * 0.45, y: jp.y - jt.y * 0.45 });
  const B = new Poly(bsp.pts);
  const bz = B.cum[bsp.idx[2 + B_WP.findIndex((q) => q[2] === 'LHP')]];

  // turnback siding in the tunnel west of Tiu Keng Leng
  const a2 = tik - 1.1, sd1 = a2 - 0.3, sd0 = sd1 - 0.6, a1 = sd0 - 0.3;
  // depot beside the LOHAS Park branch, on the landward (east) side
  const eA = 1.3, D0 = eA + 0.5, wA = bz - 0.85 - 0.35, D1 = wA - 0.5;
  const YO = 4 * U;
  const LANES = 4, LSP = 1.3 * U;
  if (D1 - D0 < 1.5 || a1 < yat + PL + 0.7 || cJ < tko + PL + 0.4) throw new Error('Tseung Kwan O Line: geometry does not fit');

  const K = kit({ M, B }, (cl, c) => (cl === 'B' && Math.abs(c) < 1e-6 ? ['M', cJ] : null));
  const { nodes, edges, stations, stMap, sets, node, curve, seg, conn, addSt, run, terminus, E, sig, pts, points, turn2 } = K;

  addSt('NOP', '北角', 'M', nop, 1, U, 0, 1.6, true);
  addSt('QUB', '鰂魚涌', 'M', qub, 1, U, 0, 1.3);
  addSt('YAT', '油塘', 'M', yat, 1, U, 0, 1.4);
  addSt('TIK', '調景嶺', 'M', tik, -1, U, 0, 1.6);
  addSt('TKO', '將軍澳', 'M', tko, 1, U, 0, 1.5);
  addSt('HAH', '坑口', 'M', hah, -1, U, 0, 1.0);
  addSt('POA', '寶琳', 'M', poa, 1, U, 0, 1.3, true);
  addSt('LHP', '康城', 'B', bz, -1, U, 0.9, 0, true);
  const UP_SHARE: Record<string, number> = { NOP: 0, QUB: 0.15, YAT: 0.4, TIK: 0.5, TKO: 0.72, HAH: 0.9, POA: 1, LHP: 1 };
  for (const q of stations) {
    q.up = { A: UP_SHARE[q.id], T: UP_SHARE[q.id] };
    q.stop = { A: true, T: true };
  }

  terminus('NOP', 'M', nop, -1, -U, U, 'S');
  const chain = [nop + 0.85, qub - PL, qub + PL, yat - PL, yat + PL, a1, a2, tik - PL, tik + PL, tko - PL, tko + PL, cJ];
  run('DN', 'M', U, chain, 'S');
  run('UP', 'M', -U, chain.slice().reverse(), 'S');
  K.centreSiding('TKS', 'M', a1, sd0, sd1, a2);

  // Po Lam branch
  run('PD', 'M', U, [cJ, hah - PL, hah + PL, poa - 0.85], 'T');
  run('PU', 'M', -U, [poa - 0.85, hah + PL, hah - PL, cJ + 0.4, cJ], 'T');
  terminus('POA', 'M', poa, 1, U, -U, 'T');
  // LOHAS Park branch
  run('BD', 'B', U, [0, eA, wA, bz - 0.85], 'A');
  run('BU', 'B', -U, [bz - 0.85, wA, eA, 0.4, 0], 'A');
  terminus('LHP', 'B', bz, 1, U, -U, 'A');

  // Tseung Kwan O depot
  seg('tkdE', 'B', YO, D0 + 0.55, D0, { kind: 'D', bidir: true, depot: 'E' });
  conn('tkdE_out', 'B', YO, D0, -U, eA, { kind: 'D', flyover: true });
  conn('tkdE_in', 'B', U, eA, YO, D0, { kind: 'D' });
  seg('tkdW', 'B', YO, D1 - 0.55, D1, { kind: 'D', bidir: true, depot: 'W' });
  conn('tkdW_out', 'B', YO, D1, U, wA, { kind: 'D' });
  conn('tkdW_in', 'B', -U, wA, YO, D1, { kind: 'D', flyover: true });

  turn2('QUB', 'M', qub, E('DN_QUB'), E('UP_QUB'));
  turn2('YAT', 'M', yat, E('DN_YAT'), E('UP_YAT'));
  turn2('TIK', 'M', tik, E('DN_TIK'), E('UP_TIK'));
  turn2('TKO', 'M', tko, E('DN_TKO'), E('UP_TKO'));
  turn2('HAH', 'M', hah, E('PD_HAH'), E('PU_HAH'));

  sig('J_T', 'PU2', '將軍澳東 寶琳');
  sig('J_A', 'BU2', '將軍澳東 康城');
  sig('TIK_DN', 'DN_TIK', '調景嶺 東行');
  sig('YAT_UP', 'UP_YAT', '油塘 西行');
  const pj = pts('P_J', node('M', U, cJ), 'BD0', 'PD0');
  pj.names = ['康城', '寶琳'];
  points.push(pj);

  K.finish();

  // depot yard (decorative) and slots
  const yardTracks: Pt[][] = [];
  const slots: Record<Line, { x: number; y: number; a: number }[]> = { A: [], T: [] };
  const lanePts = (off: number, c0: number, c1: number) => {
    const out: Pt[] = [];
    const q = Math.ceil(Math.abs(c1 - c0) / 0.04);
    for (let i = 0; i <= q; i++) out.push(B.off(c0 + ((c1 - c0) * i) / q, off));
    return out;
  };
  yardTracks.push(lanePts(YO, D0, D1));
  for (let i = 1; i <= LANES; i++) {
    const off = YO + LSP * i;
    yardTracks.push([...curve('B', YO, D0 + 0.05, off, D0 + 0.4), ...lanePts(off, D0 + 0.4, D1 - 0.4), ...curve('B', off, D1 - 0.4, YO, D1 - 0.05)]);
    for (const c of [D0 + 0.4 + 0.2, D1 - 0.4 - 0.2]) {
      const q = B.off(c, off);
      const tn = B.tan(c);
      (i <= 2 ? slots.A : slots.T).push({ x: q.x, y: q.y, a: Math.atan2(tn.y, tn.x) });
    }
  }
  const outer = YO + LSP * LANES + 1.6 * U;
  const yardOutline: Pt[] = [...lanePts(2.3 * U, D0 - 0.25, D1 + 0.25), ...lanePts(outer, D1 + 0.15, D0 - 0.15)];
  const shed: Pt[] = [...lanePts(YO + LSP * 0.4, D0 + 0.6, D1 - 0.6), ...lanePts(YO + LSP * (LANES + 0.6), D1 - 0.6, D0 + 0.6)];

  const mid = (D0 + D1) / 2;
  // Depot chips: placed for the portrait view (east at the top, turned a little so the line
  // runs straight down the screen). (left, up) are screen directions in kilometres.
  const ROT = -Math.PI / 2 + 0.28;
  const base = B.at(mid);
  const scr = (left: number, up: number): Pt => ({
    x: base.x - left * Math.cos(ROT) - up * Math.sin(ROT),
    y: base.y + left * Math.sin(ROT) - up * Math.cos(ROT),
  });
  const j0 = M.at(cJ + 1.3);
  const j1 = B.at(1.5);
  const info: NetInfo = {
    id: 'tkl', title: '將軍澳綫', city: '北角', depotName: '將軍澳車廠', reroute: true,
    outExit: (line) => (line === 'T' ? 'E' : 'W'), // Po Lam trains leave towards Tiu Keng Leng and turn in the siding
    line: {
      // colours follow the platform indicator lights: purple-blue for LOHAS Park, orange for Po Lam
      A: {
        name: '將軍澳綫（康城）', code: 'H', speed: 0.33, cap: 250, platCap: 85, dn: '康城',
        order: ['NOP', 'QUB', 'YAT', 'TIK', 'TKO', 'LHP'],
        pos: ['NOP_ap-', 'DN_TIK', 'LHP_ap-', 'UP_YAT'],
        night: { rail: '150,110,235', tone: '#c3c7ff', ring: '195,199,255', fx: '#b3b8ff' },
        day: { rail: '110,70,190', tone: '#454cc4', ring: '69,76,196' },
      },
      T: {
        name: '將軍澳綫（寶琳）', code: 'P', speed: 0.33, cap: 250, platCap: 85, dn: '寶琳',
        order: ['NOP', 'QUB', 'YAT', 'TIK', 'TKO', 'HAH', 'POA'],
        pos: ['NOP_dp', 'DN_YAT', 'DN_TKO', 'POA_ap-', 'PU_HAH', 'UP_TIK', 'UP_QUB'],
        night: { rail: '163,95,207', tone: '#ffd08a', ring: '255,208,138', fx: '#ffbf6b' },
        day: { rail: '125,73,157', tone: '#b56a0a', ring: '181,106,10' },
      },
    },
    shared: { night: '163,95,207', day: '125,73,157' },
    spare: 'TKS',
    sidings: { TKS: { st: 'TIK', label: '調景嶺折返' } },
    shut: null,
    shutDir: 1,
    shutSiding: null,
    eventOnly: [],
    alight: 1.6,
    ends: (serve, heading) => (heading > 0 ? (serve === 'A' ? ['LHP', 'POA'] : ['POA', 'LHP']) : ['NOP']),
    exitGoal: (exit, line) => (exit === 'E' ? 'NOP' : line === 'A' ? 'LHP' : 'POA'),
    exitFor: (st) => (st.id === 'LHP' ? 'W' : 'E'),
    pool: (st) => (st === 'LHP' ? 'A' : 'T'),
    zone: (st) => (st === 'NOP' || st === 'QUB' ? 'city' : st === 'YAT' ? 'flat' : 'home'),
    away: (serve) => (serve === 'A' ? '康城' : '寶琳'),
    termCost: () => 0,
    slZone: () => M.off((yat + tik) / 2, -U),
    link: new Set<Edge>(),
    rot: { portrait: ROT, landscape: 0 },
    firstClass: false,
    wrongMsg: (serve) => (serve === 'T' ? '寶琳列車誤入康城支綫！' : '康城列車誤入寶琳方向！'),
  };

  return {
    id: 'tkl', map: TKL_MAP, info, M, nodes, edges, stations, signals: K.signals, points, E, drl: null,
    st: (id: string) => stMap.get(id)!,
    ch: { nop, qub, yat, tik, tko, hah, poa, cJ, bz, eA, wA, D0, D1 },
    yardTracks, yardOutline, shed, slots,
    depotPos: B.off(mid, YO + LSP * 2),
    chip: { A: scr(-3.3, 2.9), T: scr(3.3, 2.9) },
    chipAnchor: { A: B.off(mid + 0.45, outer), T: B.off(mid - 0.45, outer) },
    depotLabel: scr(0, 2.9),
    zoneUp: M.off((yat + PL + a1) / 2, 0),
    zoneDn: { x: (j0.x + j1.x) / 2, y: (j0.y + j1.y) / 2 },
    sets,
    stubs: { E: ['tkdE', 'tkdE_out', 'tkdE_in'], W: ['tkdW', 'tkdW_out', 'tkdW_in'] },
  };
}
