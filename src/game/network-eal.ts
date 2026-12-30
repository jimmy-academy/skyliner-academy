// East Rail Line: Admiralty to Lo Wu, with the Lok Ma Chau spur and the Racecourse loop.
//
//   ADM ═ EXC ═ cross-harbour tunnel ═ HUH ═ MKK (middle track) ═ KOT ═ Beacon Hill
//   tunnel ═ TAW ═ SHT (four platform tracks) ═╦═ FOT ═══ Ho Tung Lau depot ═══╦═ UNI
//                                               ╚═ Racecourse loop (RAC) ═══════╝
//   ═ TAP (middle track) ═ TWO ═ FAN ═ SHS ═╦═ LOW
//                                            ╚═ Lok Ma Chau spur ═ LMC
//
// "DN" = northbound, away from Admiralty (increasing chainage); "UP" = towards Admiralty.
// Trains run on the left, so the northbound track is the western one (+U).
//
// Two services share the line: line T runs to Lo Wu and line A to Lok Ma Chau. Passengers at
// the shared stations take whichever train comes, so those stations keep a single crowd.

import { Pt, Poly, spline } from './geom';
import { ll } from './mapdata';
import { EAL_MAP } from './mapdata-eal';
import { U, PL, kit, Edge, Line } from './netkit';
import type { Net, NetInfo } from './network';

type WP = [number, number, string?];

// Station positions follow the real line; between Sha Tin and University they are spread out
// a little so the depot and the Racecourse loop have room at the game's exaggerated track gauge.
const M_WP: WP[] = [
  [114.156, 22.2788],
  [114.161, 22.279, 'ADM'],
  [114.169, 22.28],
  [114.1768, 22.2822, 'EXC'],
  [114.1822, 22.2868],
  [114.1845, 22.2945],
  [114.1822, 22.3029, 'HUH'],
  [114.179, 22.3105],
  [114.175, 22.3165],
  [114.1726, 22.3221, 'MKK'],
  [114.1728, 22.3295],
  [114.1762, 22.3372, 'KOT'],
  [114.1795, 22.348],
  [114.18, 22.36],
  [114.1787, 22.37, 'TAW'],
  [114.1812, 22.376],
  [114.1872, 22.3806, 'SHT'],
  [114.1925, 22.386],
  [114.1968, 22.3914, 'FOT'],
  [114.203, 22.4015],
  [114.209, 22.4125],
  [114.2125, 22.424],
  [114.2128, 22.429, 'UNI'],
  [114.2105, 22.435],
  [114.204, 22.4405],
  [114.195, 22.444],
  [114.183, 22.4458],
  [114.1705, 22.4447, 'TAP'],
  [114.159, 22.453, 'TWO'],
  [114.153, 22.4615],
  [114.1475, 22.473],
  [114.1425, 22.484],
  [114.1386, 22.4922, 'FAN'],
  [114.133, 22.4972],
  [114.128, 22.5014, 'SHS'],
  [114.124, 22.5068, 'J'],
  [114.1195, 22.515],
  [114.115, 22.5235],
  [114.1133, 22.5284, 'LOW'],
  [114.1125, 22.5325],
];

const B_WP: WP[] = [
  [114.124, 22.5068],
  [114.1185, 22.5112],
  [114.109, 22.5132],
  [114.096, 22.5138],
  [114.082, 22.5142],
  [114.07, 22.5146],
  [114.0655, 22.5148, 'LMC'],
  [114.0612, 22.515],
];

function buildCL(wp: WP[], pre?: Pt) {
  const pts = wp.map(([lo, la]) => ll(lo, la));
  const sp = spline(pts, 0.03, pre);
  const poly = new Poly(sp.pts);
  const marks: Record<string, number> = {};
  wp.forEach((w, i) => {
    if (w[2]) marks[w[2]] = poly.cum[sp.idx[i]];
  });
  return { poly, marks };
}

export function buildEAL(): Net {
  const mcl = buildCL(M_WP);
  const M = mcl.poly;
  const cm = mcl.marks;
  const a = cm.ADM, e = cm.EXC, h = cm.HUH, m = cm.MKK, k = cm.KOT, w = cm.TAW, s = cm.SHT, f = cm.FOT;
  const u = cm.UNI, p = cm.TAP, o = cm.TWO, n = cm.FAN, g = cm.SHS, z = cm.LOW, cJ = cm.J;
  const bcl = buildCL(B_WP, M.at(cJ - 0.9));
  const B = bcl.poly;
  const bz = bcl.marks.LMC;

  // ---------------------------------------------------------- key chainages
  const mA1 = m - 0.6, mA2 = m + 0.6; // Mong Kok East middle track
  const pA1 = p - 0.6, pA2 = p + 0.6; // Tai Po Market middle track
  const sL0 = s - PL - 0.45, sL1 = s + PL + 0.45; // Sha Tin: ends of the outer platform loops
  const cA = sL1 + 0.1; // Racecourse loop leaves the main line
  const cB = u - PL - 0.12; // … and rejoins it
  const eA = f + PL + 0.14; // depot connection, city end
  const D0 = eA + 0.5, D1 = cB - 1.35; // depot yard: the loop needs the last stretch to swing back in
  const wA = D1 + 0.5; // depot connection, country end
  const YO = -4 * U; // depot lead lane (east of the main line)
  const LANES = 5, LSP = 1.3 * U;
  const RLAT = -(Math.abs(YO) + LSP * LANES + 1.6 * U + 3.2 * U); // Racecourse loop, east of the yard
  if (D1 - D0 < 1.6 || cA > f - PL - 0.05) throw new Error('East Rail: no room for the depot or the loop');

  // ---------------------------------------------------------- Racecourse loop centre-line
  const rMid = (D0 + D1) / 2;
  const rw: [number, number][] = [
    [cA, 0], [cA + 0.26, -0.07], [cA + 0.62, -0.45], [cA + 1.0, RLAT * 0.86], [D0 + 0.2, RLAT],
    [rMid, RLAT],
    [D1 - 0.2, RLAT], [cB - 1.0, RLAT * 0.86], [cB - 0.62, -0.45], [cB - 0.26, -0.07], [cB, 0], [cB + 0.3, 0],
  ];
  const rsp = spline(rw.map(([c, off]) => M.off(c, off)), 0.03, M.at(cA - 0.3));
  const R = new Poly(rsp.pts.slice(0, rsp.idx[rw.length - 2] + 1));
  const RL = R.len;
  const rr = R.cum[rsp.idx[5]]; // Racecourse station

  const K = kit({ M, B, R }, (cl, c) => {
    if (cl === 'B' && Math.abs(c) < 1e-6) return ['M', cJ];
    if (cl === 'R' && Math.abs(c) < 1e-6) return ['M', cA];
    if (cl === 'R' && Math.abs(c - RL) < 1e-6) return ['M', cB];
    return null;
  });
  const { nodes, edges, stations, stMap, sets, node, curve, seg, conn, addSt, run, terminus, E, sig, pts, points, laneAt, turn2 } = K;

  // ---------------------------------------------------------- stations
  // side: +1 puts the name west of a northbound track, -1 east of it
  addSt('ADM', '金鐘', 'M', a, 1, U, 0, 2.0, true);
  addSt('EXC', '會展', 'M', e, -1, U, 0, 0.9);
  addSt('HUH', '紅磡', 'M', h, -1, U, 0, 1.3);
  addSt('MKK', '旺角東', 'M', m, -1, U, 0, 1.1);
  addSt('KOT', '九龍塘', 'M', k, 1, U, 0, 1.7);
  addSt('TAW', '大圍', 'M', w, 1, U, 0, 1.7);
  addSt('SHT', '沙田', 'M', s, -1, 3 * U, 0, 1.9);
  addSt('FOT', '火炭', 'M', f, 1, U, 0, 0.8);
  addSt('RAC', '馬場', 'R', rr, -1, U, 0, 1.0);
  addSt('UNI', '大學', 'M', u, 1, U, 0, 0.9);
  addSt('TAP', '大埔墟', 'M', p, 1, U, 0, 1.4);
  addSt('TWO', '太和', 'M', o, -1, U, 0, 1.0);
  addSt('FAN', '粉嶺', 'M', n, 1, U, 0, 1.4);
  addSt('SHS', '上水', 'M', g, -1, U, 0, 1.7);
  addSt('LOW', '羅湖', 'M', z, 1, 3 * U, 0, 2.1, true);
  addSt('LMC', '落馬洲', 'B', bz, 1, U, 0.75, 0, true);
  const UP_SHARE: Record<string, number> = {
    ADM: 0, EXC: 0.2, HUH: 0.3, MKK: 0.35, KOT: 0.4, TAW: 0.5, SHT: 0.58, FOT: 0.6, RAC: 0.75, UNI: 0.6,
    TAP: 0.68, TWO: 0.72, FAN: 0.74, SHS: 0.7, LOW: 1, LMC: 1,
  };
  stMap.get('RAC')!.big = 2.5; // built for race-day crowds
  for (const q of stations) {
    q.up = { A: UP_SHARE[q.id], T: UP_SHARE[q.id] };
    q.stop = { A: true, T: true }; // both services call everywhere they pass
  }

  // ---------------------------------------------------------- main line
  terminus('ADM', 'M', a, -1, -U, U, 'S');
  const chain = [
    a + 0.85, e - PL, e + PL, h - PL, h + PL, mA1, m - PL, m + PL, mA2, k - PL, k + PL, w - PL, w + PL,
    sL0, s - PL, s + PL, sL1, cA, f - PL, f + PL, eA, wA, cB, u - PL, u + PL, pA1, p - PL, p + PL, pA2,
    o - PL, o + PL, n - PL, n + PL, g - PL, g + PL, cJ,
  ];
  for (let i = 1; i < chain.length; i++) {
    if (chain[i] - chain[i - 1] < 0.05) throw new Error(`East Rail: track piece ${i} is too short`);
  }
  run('DN', 'M', U, chain, 'S');
  run('UP', 'M', -U, chain.slice().reverse(), 'S');
  // Mong Kok East and Tai Po Market: a middle platform track between the running lines,
  // used to turn trains short and to stable a spare
  const midTrack = (name: string, st: string, c: number, a1: number, a2: number) => {
    const sid = K.centreSiding(name, 'M', a1, c - 0.3, c + 0.3, a2);
    sid.station = stMap.get(st)!;
  };
  midTrack('MKM', 'MKK', m, mA1, mA2);
  midTrack('TPM', 'TAP', p, pA1, pA2);

  // Sha Tin: two island platforms, four tracks. Trains normally run straight through the
  // inner pair; the outer pair lets a second train stand in the station at the same time.
  conn('shtDivD', 'M', U, sL0, 3 * U, s - PL, { kind: 'S' });
  seg('LD_SHT', 'M', 3 * U, s - PL, s + PL, { kind: 'S', station: 'SHT' });
  conn('shtMrgD', 'M', 3 * U, s + PL, U, sL1, { kind: 'S' });
  conn('shtDivU', 'M', -U, sL1, -3 * U, s + PL, { kind: 'S' });
  seg('LU_SHT', 'M', -3 * U, s + PL, s - PL, { kind: 'S', station: 'SHT' });
  conn('shtMrgU', 'M', -3 * U, s - PL, -U, sL0, { kind: 'S' });

  // ---------------------------------------------------------- Racecourse loop
  run('RD', 'R', U, [0, rr - PL, rr + PL, RL], 'S');
  run('RU', 'R', -U, [RL, rr + PL, rr - PL, 0], 'S');
  // the northbound loop track crosses over the southbound main line at either end
  E('RD0').flyover = true;
  E('RD2').flyover = true;

  // ---------------------------------------------------------- Ho Tung Lau depot
  seg('htlE', 'M', YO, D0 + 0.55, D0, { kind: 'D', bidir: true, depot: 'E' });
  conn('htlE_out', 'M', YO, D0, -U, eA, { kind: 'D' });
  conn('htlE_in', 'M', U, eA, YO, D0, { kind: 'D', flyover: true });
  seg('htlW', 'M', YO, D1 - 0.55, D1, { kind: 'D', bidir: true, depot: 'W' });
  conn('htlW_out', 'M', YO, D1, U, wA, { kind: 'D', flyover: true });
  conn('htlW_in', 'M', -U, wA, YO, D1, { kind: 'D' });

  // ---------------------------------------------------------- Lo Wu and the Lok Ma Chau spur
  seg('LDw', 'M', U, cJ, z - 0.85, { kind: 'T' });
  seg('LUw0', 'M', -U, z - 0.85, cJ + 0.4, { kind: 'T' });
  seg('LUw1', 'M', -U, cJ + 0.4, cJ, { kind: 'T' });
  terminus('LOW', 'M', z, 1, U, -U, 'T', -3 * U);
  run('BD', 'B', U, [0, bz - 0.85], 'A');
  run('BU', 'B', -U, [bz - 0.85, 0.4, 0], 'A');
  terminus('LMC', 'B', bz, 1, U, -U, 'A');

  // ---------------------------------------------------------- reversing crossovers
  const P = (name: string) => E(name);
  turn2('EXC', 'M', e, P('DN_EXC'), P('UP_EXC'));
  turn2('HUH', 'M', h, P('DN_HUH'), P('UP_HUH'));
  turn2('KOT', 'M', k, P('DN_KOT'), P('UP_KOT'));
  turn2('TAW', 'M', w, P('DN_TAW'), P('UP_TAW'));
  turn2('SHT', 'M', s, P('DN_SHT'), P('UP_SHT'));
  turn2('FOT', 'M', f, P('DN_FOT'), null, 0.3); // the depot leads take the country side
  turn2('UNI', 'M', u, null, P('UP_UNI')); // the loop and the depot leads take the city side
  turn2('TWO', 'M', o, P('DN_TWO'), P('UP_TWO'));
  turn2('FAN', 'M', n, P('DN_FAN'), P('UP_FAN'));
  turn2('SHS', 'M', g, P('DN_SHS'), P('UP_SHS'));

  // ---------------------------------------------------------- signals and points
  sig('J_T', 'LUw0', '上水北 羅湖');
  sig('J_A', 'BU0', '上水北 落馬洲');
  sig('SHS_UP', 'UP_SHS', '上水 南行');
  sig('TAP_UP', 'UP_TAP', '大埔墟 南行');
  sig('SHT_UP', 'UP_SHT', '沙田 南行');
  sig('KOT_DN', 'DN_KOT', '九龍塘 北行');
  const pj = pts('P_J', node('M', U, cJ), 'BD0', 'LDw');
  pj.names = ['落馬洲', '羅湖'];
  const viaFot = laneAt(U, cA + 0.03)!;
  const viaFotS = laneAt(-U, cB - 0.03)!;
  const prN = pts('P_RACN', node('M', U, cA), viaFot.name, 'RD0');
  const prS = pts('P_RACS', node('M', -U, cB), viaFotS.name, 'RU0');
  for (const q of [prN, prS]) {
    q.free = true;
    q.def = 0;
    q.names = ['火炭', '馬場'];
  }
  points.push(pj, prN, prS);

  // ---------------------------------------------------------- closures
  // Hung Hom to Mong Kok East shut: the running lines through Mong Kok East go too, so a
  // southbound train waits at Kowloon Tong until it is sent into the middle track to turn
  const between = (off: number) =>
    edges.filter((q) => q.cl === 'M' && Math.abs(q.off - off) < 1e-6 && q.ca !== undefined &&
      Math.min(q.ca, q.cb!) >= h + PL - 1e-6 && Math.max(q.ca, q.cb!) <= mA2 + 1e-6);
  sets.huhDN = between(U);
  sets.huhUP = between(-U);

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
  yardTracks.push(lanePts(YO, D0, D1));
  for (let i = 1; i <= LANES; i++) {
    const off = YO - LSP * i;
    yardTracks.push([...curve('M', YO, D0 + 0.1, off, D0 + 0.5), ...lanePts(off, D0 + 0.5, D1 - 0.5), ...curve('M', off, D1 - 0.5, YO, D1 - 0.1)]);
    for (const c of [D0 + 0.5 + 0.2, D1 - 0.5 - 0.2]) {
      const q = M.off(c, off);
      const tn = M.tan(c);
      (i <= 2 ? slots.A : slots.T).push({ x: q.x, y: q.y, a: Math.atan2(tn.y, tn.x) });
    }
  }
  const outer = YO - LSP * LANES - 1.6 * U;
  const yardOutline: Pt[] = [...lanePts(-2.3 * U, D0 - 0.3, D1 + 0.3), ...lanePts(outer, D1 + 0.2, D0 - 0.2)];
  const shed: Pt[] = [...lanePts(YO - LSP * 0.4, D0 + 0.75, D1 - 0.75), ...lanePts(YO - LSP * (LANES + 0.6), D1 - 0.75, D0 + 0.75)];

  const mid = (D0 + D1) / 2;
  // Depot chips: placed for the tilted portrait view, in the empty hills left of the line.
  // (dx, dy) below are screen-left and screen-up in kilometres.
  const ROT = 0.3;
  const base = M.at(mid);
  const scr = (left: number, up: number): Pt => ({
    x: base.x - left * Math.cos(ROT) - up * Math.sin(ROT),
    y: base.y + left * Math.sin(ROT) - up * Math.cos(ROT),
  });
  // the racecourse itself lies beyond the station, between the loop and the Shing Mun River
  const rt = R.tan(rr);
  const rc = R.off(rr, -0.58);
  const racecourse = { c: rc, ang: Math.atan2(rt.y, rt.x), rx: 0.52, ry: 0.23 };
  const info: NetInfo = {
    id: 'eal', title: '東鐵綫', city: '金鐘', depotName: '何東樓車廠', reroute: true,
    line: {
      A: {
        name: '東鐵綫（落馬洲）', code: 'M', speed: 0.34, cap: 275, platCap: 100, dn: '落馬洲',
        order: ['ADM', 'EXC', 'HUH', 'MKK', 'KOT', 'TAW', 'SHT', 'FOT', 'RAC', 'UNI', 'TAP', 'TWO', 'FAN', 'SHS', 'LMC'],
        pos: ['ADM_ap-', 'DN_MKK', 'DN_TAW', 'DN_FOT', 'DN_TAP', 'DN_FAN', 'LMC_ap-', 'UP_SHS', 'UP_TWO', 'UP_UNI', 'UP_SHT', 'UP_KOT', 'UP_HUH'],
        night: { rail: '155,140,255', tone: '#cfc6ff', ring: '207,198,255', fx: '#c3b8ff' },
        day: { rail: '98,80,214', tone: '#5a46c8', ring: '90,70,200' },
      },
      T: {
        name: '東鐵綫（羅湖）', code: 'E', speed: 0.34, cap: 275, platCap: 100, dn: '羅湖',
        order: ['ADM', 'EXC', 'HUH', 'MKK', 'KOT', 'TAW', 'SHT', 'FOT', 'RAC', 'UNI', 'TAP', 'TWO', 'FAN', 'SHS', 'LOW'],
        pos: ['ADM_dp', 'DN_HUH', 'DN_KOT', 'DN_SHT', 'DN_UNI', 'DN_TWO', 'DN_SHS', 'LOW_ap-', 'UP_FAN', 'UP_TAP', 'UP_FOT', 'UP_TAW', 'UP_MKK', 'UP_EXC'],
        night: { rail: '83,183,232', tone: '#a8dcf7', ring: '168,220,247', fx: '#8fd2f5' },
        day: { rail: '24,128,190', tone: '#0f6ea8', ring: '15,110,168' },
      },
    },
    shared: { night: '83,183,232', day: '24,128,190' },
    spare: 'TPM',
    sidings: { MKM: { st: 'MKK', label: '旺角東折返' }, TPM: { st: 'TAP', label: '大埔墟折返' } },
    shut: ['huhDN', 'huhUP'],
    shutDir: -1,
    shutSiding: 'MKM',
    ends: (serve, heading) => (heading > 0 ? (serve === 'A' ? ['LMC', 'LOW'] : ['LOW', 'LMC']) : ['ADM']),
    exitGoal: (exit, line) => (exit === 'E' ? 'ADM' : line === 'A' ? 'LMC' : 'LOW'),
    exitFor: (st) => (st.cl === 'M' && st.c < mid ? 'E' : 'W'),
    pool: (st) => (st === 'LMC' ? 'A' : 'T'),
    zone: (st) => (['ADM', 'EXC', 'HUH', 'MKK', 'KOT'].includes(st) ? 'city' : ['LOW', 'LMC', 'RAC'].includes(st) ? 'flat' : 'home'),
    away: (serve) => (serve === 'A' ? '落馬洲' : '羅湖'),
    termCost: () => 0,
    slZone: () => M.off((h + m) / 2, -U),
    link: new Set<Edge>(),
    // tilted a little so the line from Admiralty to Lo Wu and the spur fill a tall screen
    rot: { portrait: ROT, landscape: Math.PI / 2 + ROT },
    firstClass: true,
    wrongMsg: (serve) => (serve === 'T' ? '羅湖列車誤入落馬洲支綫！' : '落馬洲列車誤入羅湖方向！'),
    eventOnly: ['RAC'],
    alight: 2.4, // a long line with many short trips: trains turn their load over faster
  };

  return {
    id: 'eal', map: EAL_MAP, info, M, nodes, edges, stations, signals: K.signals, points, E, drl: null, racecourse,
    st: (id: string) => stMap.get(id)!,
    ch: { a, e, h, m, k, w, s, f, u, p, o, n, g, z, cJ, cA, cB, eA, wA, D0, D1, rr },
    yardTracks, yardOutline, shed, slots,
    depotPos: M.off(mid, YO - LSP * 2.6),
    chip: { A: scr(5.7, 1.15), T: scr(5.7, -0.95) },
    chipAnchor: { A: M.off(mid + 0.45, -2.3 * U), T: M.off(mid - 0.45, -2.3 * U) },
    depotLabel: scr(5.7, 2.35),
    zoneUp: M.off(k + (w - k) * 0.6, 0),
    zoneDn: M.off(u + 1.6, 0),
    sets,
    stubs: { E: ['htlE', 'htlE_out', 'htlE_in'], W: ['htlW', 'htlW_out', 'htlW_in'] },
  };
}
