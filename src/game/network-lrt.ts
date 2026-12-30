// Light Rail, Tuen Mun: routes 614P and 615P.
//
// Both routes run between Tuen Mun Ferry Pier and Siu Hong: 614P by the east side of town
// (Town Centre, San Hui), 615P by the west side (Butterfly, Leung King). At either end a
// vehicle changes route number and carries on, so the pair works as one loop:
//
//        ┌──────────── Siu Hong ────────────┐
//   615P │ (west side, stops marked T)      │ 614P (east side, stops marked A)
//        └──────── Tuen Mun Ferry Pier ─────┘
//
// One closed centre-line, chainage rising anticlockwise from just past Ferry Pier, up the east
// side, round Siu Hong and down the west side. Vehicles keep left: the inner track (+U) is
// anticlockwise, the outer track (−U) clockwise. Nothing reverses.
//
// Other routes (614, 615, 507, 610, 505) share parts of this track. They are modelled only
// where they overlap: vehicles enter from a stub, call at the stops and leave by another stub.
//
// Stop positions are schematic and the area is drawn magnified (see mapdata-lrt.ts).

import { Pt, Poly, spline } from './geom';
import { LRT_MAP, lrtP } from './mapdata-lrt';
import { U, kit, Edge, Line } from './netkit';
import type { Net, NetInfo } from './network';

/** [id, name, lon, lat, 614P rate, 615P rate, share of passengers heading down-chainage] */
type Stop = [string, string, number, number, number, number, number];
const EAST: Stop[] = [
  ['SHE', '兆禧', 113.9675, 22.374, 0.16, 0, 0.2],
  ['TMP', '屯門泳池', 113.9712, 22.3758, 0.16, 0, 0.25],
  ['GOV', '豐景園', 113.9742, 22.378, 0.16, 0, 0.3],
  ['SLU', '兆麟', 113.976, 22.3812, 0.2, 0, 0.3],
  ['ONT', '安定', 113.9748, 22.385, 0.24, 0, 0.35],
  ['TOC', '市中心', 113.9752, 22.3888, 0.42, 0, 0.45],
  ['PUT', '杯渡', 113.9768, 22.3924, 0.2, 0, 0.4],
  ['HFT', '何福堂', 113.9785, 22.3958, 0.18, 0, 0.35],
  ['SAH', '新墟', 113.9795, 22.3995, 0.28, 0, 0.35],
  ['PRV', '景峰', 113.9802, 22.4035, 0.18, 0, 0.3],
  ['FUT', '鳳地', 113.9808, 22.4075, 0.16, 0, 0.25],
];
const WEST: Stop[] = [
  ['KEL', '麒麟', 113.976, 22.4135, 0, 0.16, 0.75],
  ['CHC', '青松', 113.9725, 22.4128, 0, 0.18, 0.72],
  ['KIS', '建生', 113.969, 22.4112, 0, 0.24, 0.7],
  ['TNK', '田景', 113.9658, 22.4088, 0, 0.24, 0.68],
  ['LEK', '良景', 113.9635, 22.4055, 0, 0.3, 0.65],
  ['SAW', '新圍', 113.964, 22.4018, 0, 0.2, 0.6],
  ['SHP', '石排', 113.9652, 22.3984, 0, 0.2, 0.55],
  ['MIK', '鳴琴', 113.9645, 22.3948, 0, 0.2, 0.5],
  ['TSW', '青雲', 113.9655, 22.3913, 0, 0.18, 0.45],
  ['TST', '青山村', 113.9648, 22.3878, 0, 0.16, 0.42],
  ['LUM', '龍門', 113.9635, 22.3845, 0, 0.18, 0.4],
  ['LRD', '輕鐵車廠', 113.9622, 22.381, 0, 0.14, 0.38],
  ['BUT', '蝴蝶', 113.9612, 22.3776, 0, 0.24, 0.35],
  ['MEG', '美樂', 113.9615, 22.3745, 0, 0.18, 0.35],
];
const SIH: [number, number] = [113.9792, 22.4118];
const FEP: [number, number] = [113.963, 22.3722];
const SEAM: [number, number] = [113.9638, 22.3722]; // chainage 0: just east of Ferry Pier

export function buildLRT(): Net {
  const PLl = 0.22; // half a stop's platform
  const ring: [number, number, string?][] = [
    [SEAM[0], SEAM[1]],
    ...EAST.map((q): [number, number, string] => [q[2], q[3], q[0]]),
    [SIH[0], SIH[1], 'SIH'],
    ...WEST.map((q): [number, number, string] => [q[2], q[3], q[0]]),
    [FEP[0], FEP[1], 'FEP'],
    [SEAM[0], SEAM[1], '_end'],
    [EAST[0][2], EAST[0][3]], // one point past the join, so the curve closes smoothly
  ];
  const sp = spline(ring.map(([lo, la]) => lrtP(lo, la)), 0.03, lrtP(FEP[0], FEP[1]));
  const endI = ring.findIndex((q) => q[2] === '_end');
  const M = new Poly(sp.pts.slice(0, sp.idx[endI] + 1));
  const L = M.len;
  const ch: Record<string, number> = {};
  ring.forEach((q, i) => {
    if (q[2] && q[2] !== '_end') ch[q[2]] = M.cum[sp.idx[i]];
  });

  const K = kit({ M }, (_cl, c) => (Math.abs(c - L) < 1e-6 ? ['M', 0] : null), { pl: PLl });
  const { nodes, edges, stations, stMap, sets, curve, seg, conn, addSt, run, E } = K;

  // ---------------------------------------------------------- stops (names on the outside of the loop)
  for (const q of EAST) addSt(q[0], q[1], 'M', ch[q[0]], -1, U, q[4], q[5]);
  addSt('SIH', '兆康', 'M', ch.SIH, -1, U, 0.5, 0.5);
  for (const q of WEST) addSt(q[0], q[1], 'M', ch[q[0]], -1, U, q[4], q[5]);
  addSt('FEP', '屯門碼頭', 'M', ch.FEP, -1, U, 0.26, 0.26);
  for (const q of [...EAST, ...WEST]) stMap.get(q[0])!.up = { A: q[6], T: q[6] };
  // at the two ends a vehicle leaves as the other route: 614P down-chainage from Siu Hong and
  // up-chainage from Ferry Pier; 615P the opposite
  stMap.get('SIH')!.up = { A: 1, T: 0 };
  stMap.get('FEP')!.up = { A: 0, T: 1 };
  for (const q of stations) q.stop = { A: true, T: true };
  stMap.get('SIH')!.big = 2;
  stMap.get('FEP')!.big = 2;
  stMap.get('TOC')!.big = 1.5;
  // the three stops beside the depot carry their names inside the loop
  for (const id of ['TST', 'LUM', 'LRD']) stMap.get(id)!.side = 1;

  // ---------------------------------------------------------- depot and the stubs of other routes
  const YO = -4 * U;
  const eA = ch.TST + PLl + 0.2, wA = ch.BUT - PLl - 0.2;
  const D0 = eA + 0.45, D1 = wA - 0.45;
  if (D1 - D0 < 1.4) throw new Error('Light Rail: no room for the depot');
  const IN = -3.4 * U, OUT = -5.2 * U; // stubs stand outside the loop
  type Portal = { name: string; lane: 1 | -1; c: number; kind: 'in' | 'out' };
  const portals: Portal[] = [
    { name: 'pXin', lane: 1, c: 0.92, kind: 'in' },
    { name: 'pXout', lane: -1, c: 0.9, kind: 'out' },
    { name: 'pTout', lane: 1, c: ch.TOC + PLl + 0.2, kind: 'out' },
    { name: 'pTin', lane: -1, c: ch.TOC + PLl + 0.3, kind: 'in' },
    { name: 'pSout', lane: 1, c: ch.SIH + PLl + 0.2, kind: 'out' },
    { name: 'pSin', lane: -1, c: ch.SIH + PLl + 0.2, kind: 'in' },
    { name: 'pNin', lane: 1, c: ch.SIH + PLl + 0.5, kind: 'in' },
    { name: 'pNout', lane: -1, c: ch.SIH + PLl + 0.58, kind: 'out' },
    { name: 'pHout', lane: 1, c: ch.SHP + PLl + 0.2, kind: 'out' },
    { name: 'pHin', lane: -1, c: ch.SHP + PLl + 0.4, kind: 'in' },
    { name: 'pWin', lane: 1, c: ch.TSW - PLl - 0.3, kind: 'in' },
    { name: 'pWout', lane: -1, c: ch.TSW - PLl - 0.2, kind: 'out' },
    { name: 'pBout', lane: 1, c: ch.BUT + PLl + 0.2, kind: 'out' },
    { name: 'pBin', lane: -1, c: ch.MEG - PLl - 0.2, kind: 'in' },
  ];

  // ---------------------------------------------------------- the two tracks
  const lane = (sign: 1 | -1) => {
    const cs = new Set<number>([0, L]);
    for (const q of stations) {
      cs.add(q.c - PLl);
      cs.add(q.c + PLl);
    }
    cs.add(eA);
    cs.add(wA);
    for (const p of portals) if (p.lane === sign) cs.add(p.c);
    const list = [...cs].sort((a, b) => a - b);
    for (let i = 1; i < list.length; i++) {
      if (list[i] - list[i - 1] < 0.05) throw new Error(`Light Rail: track piece at ${list[i].toFixed(2)} is too short`);
    }
    return sign > 0 ? list : list.reverse();
  };
  run('I', 'M', U, lane(1), 'S'); // inner track, anticlockwise
  run('O', 'M', -U, lane(-1), 'S'); // outer track, clockwise
  // colour the track by the route that uses it: 614P east of the ends, 615P west
  for (const e of edges) {
    if (e.ca === undefined || e.station?.id === 'SIH' || e.station?.id === 'FEP') continue;
    const mid = (e.ca + e.cb!) / 2;
    e.kind = mid < ch.SIH || mid > ch.FEP ? 'A' : 'T';
  }

  seg('lrE', 'M', YO, D0 + 0.42, D0, { kind: 'D', bidir: true, depot: 'E' });
  conn('lrE_out', 'M', YO, D0, -U, eA, { kind: 'D' });
  conn('lrE_in', 'M', U, eA, YO, D0, { kind: 'D', flyover: true });
  seg('lrW', 'M', YO, D1 - 0.42, D1, { kind: 'D', bidir: true, depot: 'W' });
  conn('lrW_out', 'M', YO, D1, U, wA, { kind: 'D', flyover: true });
  conn('lrW_in', 'M', -U, wA, YO, D1, { kind: 'D' });

  for (const p of portals) {
    const s = p.lane; // direction of travel along the chainage
    const fly = p.lane > 0; // the inner track's stubs cross over the outer track
    if (p.kind === 'out') {
      conn(`${p.name}_c`, 'M', p.lane * U, p.c, OUT, p.c + s * 0.4, { kind: 'X', flyover: fly });
      seg(p.name, 'M', OUT, p.c + s * 0.4, p.c + s * 0.8, { kind: 'X' });
    } else {
      seg(p.name, 'M', IN, p.c - s * 0.8, p.c - s * 0.4, { kind: 'X' });
      conn(`${p.name}_c`, 'M', IN, p.c - s * 0.4, p.lane * U, p.c, { kind: 'X', flyover: fly });
    }
  }

  K.finish();

  // ---------------------------------------------------------- depot yard (decorative) and slots
  const yardTracks: Pt[][] = [];
  const slots: Record<Line, { x: number; y: number; a: number }[]> = { A: [], T: [] };
  const lanePts = (off: number, c0: number, c1: number) => {
    const out: Pt[] = [];
    const q = Math.ceil(Math.abs(c1 - c0) / 0.04);
    for (let i = 0; i <= q; i++) out.push(M.off(c0 + ((c1 - c0) * i) / q, off));
    return out;
  };
  const LANES = 3, LSP = 1.3 * U;
  yardTracks.push(lanePts(YO, D0, D1));
  for (let i = 1; i <= LANES; i++) {
    const off = YO - LSP * i;
    yardTracks.push([...curve('M', YO, D0 + 0.05, off, D0 + 0.4), ...lanePts(off, D0 + 0.4, D1 - 0.4), ...curve('M', off, D1 - 0.4, YO, D1 - 0.05)]);
    const n = Math.max(2, Math.floor((D1 - D0 - 0.8) / 0.42));
    for (let j = 0; j < n; j++) {
      const c = D0 + 0.4 + ((j + 0.5) * (D1 - D0 - 0.8)) / n;
      const q = M.off(c, off);
      const tn = M.tan(c);
      slots.T.push({ x: q.x, y: q.y, a: Math.atan2(tn.y, tn.x) });
    }
  }
  slots.A = slots.T;
  const outer = YO - LSP * LANES - 1.6 * U;
  const yardOutline: Pt[] = [...lanePts(-2.3 * U, D0 - 0.2, D1 + 0.2), ...lanePts(outer, D1 + 0.15, D0 - 0.15)];
  const shed: Pt[] = [...lanePts(YO - LSP * 0.4, D0 + 0.55, D1 - 0.55), ...lanePts(YO - LSP * (LANES + 0.6), D1 - 0.55, D0 + 0.55)];

  const mid = (D0 + D1) / 2;
  const base = M.at(mid);
  const east = EAST.map((q) => q[0]);
  const west = WEST.map((q) => q[0]);
  const hue = (rail: string, tone: string, ring: string, fx: string) => ({ rail, tone, ring, fx });
  const info: NetInfo = {
    id: 'lrt', title: '輕鐵 614P／615P', city: '兆康', depotName: '輕鐵車廠',
    loop: ['SIH', 'FEP'], oneFleet: true, trainLen: 0.3, cars: 2, penScale: 0.3,
    line: {
      A: {
        name: '614P', tag: '614P', code: 'L', speed: 0.27, cap: 40, platCap: 30, dn: '屯門碼頭',
        order: ['FEP', ...east, 'SIH'],
        pos: ['I_TMP', 'I_TOC', 'I_SAH', 'O_FUT', 'O_PUT', 'O_SLU'],
        night: hue('224,176,40', '#ffe08a', '255,224,138', '#ffd766'),
        day: { rail: '170,124,0', tone: '#8a6400', ring: '138,100,0' },
      },
      T: {
        name: '615P', tag: '615P', code: 'L', speed: 0.27, cap: 40, platCap: 30, dn: '屯門碼頭',
        order: ['SIH', ...west, 'FEP'],
        pos: ['I_KIS', 'I_SAW', 'I_TST', 'O_BUT', 'O_MIK', 'O_LEK', 'O_KEL'],
        night: hue('60,199,160', '#9cf0d4', '156,240,212', '#7fe6c6'),
        day: { rail: '0,140,108', tone: '#006e55', ring: '0,110,85' },
      },
    },
    shared: { night: '214,196,120', day: '120,104,40' },
    spare: null,
    sidings: {},
    shut: null,
    shutDir: 1,
    shutSiding: null,
    eventOnly: [],
    alight: 2.6,
    ends: (_serve, heading) => (heading > 0 ? ['SIH'] : ['FEP']),
    exitGoal: (exit) => (exit === 'E' ? 'SIH' : 'FEP'),
    // a target for up-chainage travel is reached on the inner track, which the far depot exit joins
    exitFor: (_st, d) => (d ? 'W' : 'E'),
    pool: (_st, serve) => serve,
    zone: (st) => (st === 'SIH' || st === 'TOC' ? 'city' : 'home'),
    away: () => '屯門碼頭',
    toward: (_st, serve, d) => ((serve === 'A') === (d === 1) ? '兆康' : '屯門碼頭'),
    termCost: () => 0,
    slZone: () => M.at(0),
    link: new Set<Edge>(),
    rot: { portrait: 0, landscape: Math.PI / 2 },
    firstClass: false,
    wrongMsg: () => '',
    npc: [
      { code: '614', from: 'pXin', to: 'pSout', every: 75 },
      { code: '614', from: 'pSin', to: 'pXout', every: 75 },
      { code: '615', from: 'pNin', to: 'pBout', every: 75 },
      { code: '615', from: 'pBin', to: 'pNout', every: 75 },
      { code: '507', from: 'pXin', to: 'pTout', every: 115 },
      { code: '507', from: 'pTin', to: 'pXout', every: 115 },
      { code: '610', from: 'pBin', to: 'pWout', every: 115 },
      { code: '610', from: 'pWin', to: 'pBout', every: 115 },
      { code: '505', from: 'pHin', to: 'pNout', every: 135 },
      { code: '505', from: 'pNin', to: 'pHout', every: 135 },
    ],
  };

  return {
    id: 'lrt', map: LRT_MAP, info, M, nodes, edges, stations, signals: K.signals, points: K.points, E, drl: null,
    st: (id: string) => stMap.get(id)!,
    ch: { ...ch, L, eA, wA, D0, D1 },
    yardTracks, yardOutline, shed, slots,
    depotPos: M.off(mid, YO - LSP * 1.5),
    // the chip stands inside the loop, east of the depot
    chip: { A: { x: base.x + 2.7, y: base.y + 1.5 }, T: { x: base.x + 2.7, y: base.y + 1.5 } },
    chipAnchor: { A: M.off(mid, 2.3 * U), T: M.off(mid, 2.3 * U) },
    depotLabel: { x: base.x + 2.7, y: base.y + 0.55 },
    zoneUp: M.off((ch.TSW + ch.TST) / 2, 0),
    zoneDn: M.off((ch.BUT + ch.MEG) / 2, 0),
    sets,
    stubs: { E: ['lrE', 'lrE_out', 'lrE_in'], W: ['lrW', 'lrW_out', 'lrW_in'] },
  };
}
