// Ten progressive shifts plus three specials based on real incidents.

import { NET } from './network';
import type { Hint, LevelDef, Sim } from './sim';

/** Repeat an event between two times with a little jitter. */
const every = (s: Sim, from: number, to: number, gap: number, fn: (i: number) => void) => {
  let i = 0;
  for (let t = from; t < to; t += gap * (0.85 + s.rand() * 0.3)) {
    const k = i++;
    s.at(t, () => fn(k));
  }
};

const depotHint = (s: Sim, line: 'A' | 'T' | null, to: { x: number; y: number }): Hint | null => {
  const d = s.depot.find((q) => !q.out && q.readyAt <= s.t && (!line || q.line === line));
  if (!d) return null;
  const p = NET.chip[d.line];
  return { kind: 'drag', from: { x: p.x, y: p.y }, to };
};


export const LEVELS: LevelDef[] = [
  {
    id: 'l1', num: 1, title: '晨早出廠', brief: '把列車由小蠔灣車廠拖到正綫，開出頭班車。',
    dur: 480, run: { A: 0, T: 0 }, depot: { A: 5, T: 7 }, feat: { dispatch: true },
    demand: () => 1.0, clock: [5.75, 8.75],
    stars: [3850, 5050, 6050],
    script: (s) => {
      s.at(1.5, () => s.alert('把列車由車廠拖到正綫出車'));
      s.at(330, () => s.alert('迪士尼開園在即：大批乘客往欣澳轉車'));
    },
    hint: (s) => (s.hintDone < 3 ? depotHint(s, null, s.hintDone % 2 ? NET.zoneDn : NET.zoneUp) : null),
  },
  {
    id: 'l2', num: 2, title: '中途掉頭', brief: '月台人潮湧現時，把剛駛過的列車拖回後面的車站：它會在下一站清客、掉頭，空車直去接人。',
    dur: 480, run: { A: 5, T: 7 }, depot: { A: 1, T: 2 }, parked: 'T', feat: {}, prio: 0,
    demand: () => 1.25, clock: [11, 14],
    stars: [49650, 51450, 52950],
    script: (s) => {
      s.at(1.5, () => s.alert('把行駛中的列車拖回後面的車站：掉頭直去'));
      const waves: [string, 0 | 1, string][] = [
        ['NAC', 0, '南昌站往香港人潮將至'],
        ['OLY', 1, '奧運站往東涌人潮將至'],
        ['LAK', 0, '荔景站往香港人潮將至'],
        ['NAC', 1, '南昌站往東涌人潮將至'],
      ];
      every(s, 14, 430, 52, (i) => {
        const w = waves[i % waves.length];
        s.wave(w[0], 'T', w[1], 520, 24, 45, w[2]);
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming[0];
      if (!inc) return null;
      for (const t of s.trains) {
        const z = s.trainZones(t).find((q) => q.kind === 'reverse' && q.st === inc.st && q.dir === inc.dir);
        if (z) return { kind: 'drag', from: { x: t.x, y: t.y }, to: { x: z.x, y: z.y } };
      }
      return null;
    },
  },
  {
    id: 'l3', num: 3, title: '空車救場', brief: '九龍站人潮湧現，把車廠的空車直接拖到九龍站。',
    dur: 480, run: { A: 5, T: 7 }, depot: { A: 3, T: 3 }, parked: 'T', feat: { rescue: ['KOW'] }, prio: 0,
    demand: () => 1.2, clock: [20.5, 23.5],
    stars: [42400, 44000, 45400],
    script: (s) => {
      s.at(1.5, () => s.alert('把空車由車廠拖到九龍站救場'));
      every(s, 12, 420, 58, (i) => {
        const line = i % 2 ? 'A' : 'T';
        // crowds leaving West Kowloon head away from Hong Kong: to the airport or home to Tung Chung
        s.wave('KOW', line, 1, line === 'A' ? 150 : 450, 26, 60, line === 'A' ? '西九散場：往機場人潮將至九龍站' : '西九散場：往東涌人潮將至九龍站');
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming.find((q) => q.st === 'KOW');
      if (!inc) return null;
      const line = inc.line;
      return depotHint(s, line, s.sidePos('KOW', inc.dir));
    },
  },
  {
    id: 'l4', num: 4, title: '壞車清客回廠', brief: '把故障列車拖到下一站清客，再拖回車廠，然後出車補位。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 2, T: 2 }, parked: 'T', feat: { dispatch: true }, prio: 0,
    demand: () => 1.15, clock: [9, 12],
    stars: [25400, 33150, 39750],
    script: (s) => every(s, 20, 490, 62, (i) => s.faultRandom(i % 3 === 1 ? 'A' : 'T')),
  },
  {
    id: 'l5', num: 5, title: '月台幕門故障', brief: '奧運、南昌幕門故障，點擊派人搶修，再用空車疏導。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 }, parked: 'T', feat: { rescue: '*' }, prio: 0,
    demand: () => 1.3, clock: [13, 16],
    stars: [33000, 43050, 51700],
    script: (s) => every(s, 18, 500, 48, (i) => s.psdFault(i % 2 ? 'NAC' : 'OLY')),
  },
  {
    id: 'l6', num: 6, title: '乘客緊急掣', brief: '列車上有人按緊急掣，點擊列車派員處理，別讓後面塞車。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 }, parked: 'T', feat: { rescue: '*' }, prio: 0,
    demand: () => 1.0, clock: [16.5, 19.5],
    stars: [33850, 44150, 53000],
    script: (s) => every(s, 15, 510, 30, () => s.alarmRandom()),
  },
  {
    id: 'l7', num: 7, title: '八號風球・青馬限速', brief: '大橋每個方向只准一列車。把東涌綫拖到青衣折返，讓機場快綫先行。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 },
    feat: { turnback: true, signals: ['TSY_T', 'TSY_A', 'SUN_UP', 'SUN_A'], dispatch: true }, prio: 0.5,
    demand: () => 1.3, clock: [14, 17],
    stars: [28150, 33300, 37750],
    script: (s) => {
      s.setWind(true);
      // typhoon: few people travel to Tung Chung, but the airport is full of stranded passengers
      s.rateMul.TUC = 0.4;
      s.rateMul.SUN = 0.4;
      s.at(1.5, () => s.alert('八號風球：青馬大橋限速，每方向一列車', 'warn'));
    },
  },
  {
    id: 'l8', num: 8, title: '博覽館散場潮', brief: '演唱會完場，把空車直接拖到博覽館站接走人潮；迪士尼煙花完場，欣澳亦會迫爆。',
    dur: 540, run: { A: 5, T: 6 }, depot: { A: 5, T: 2 }, parked: 'T', feat: { rescue: ['AWE', 'SUN'] }, prio: 0,
    demand: () => 1.25, clock: [21, 24],
    stars: [42500, 46250, 49450],
    script: (s) => {
      s.at(2, () => s.alert('博覽館演唱會即將散場，預備空車'));
      every(s, 14, 490, 46, (i) => s.wave('AWE', 'A', 0, 110 + (i % 3) * 30, 22, 20, '博覽館散場人潮即將湧到月台'));
      // the Disneyland fireworks end too: crowds change at Sunny Bay, mostly for the city
      for (const t of [180, 360]) s.at(t, () => s.disneyWave(520, 60, 25, '迪士尼煙花完場：人潮經迪士尼綫湧往欣澳'));
    },
  },
  {
    id: 'l9', num: 9, title: '單線雙程行車', brief: '大橋下行綫封閉。把列車拖過渡線改行對面路軌，並用訊號輪流放行。',
    dur: 540, run: { A: 4, T: 6 }, depot: { A: 1, T: 1 },
    feat: { signals: ['TSY_T', 'TSY_A', 'SUN_UP', 'SUN_A'], turnback: true, withdraw: true }, prio: 0.3,
    demand: () => 1.0, clock: [9.5, 12.5],
    stars: [18750, 24450, 29350],
    script: (s) => {
      s.setClosed('bridgeDN', true);
      s.at(1.5, () => s.alert('青馬大橋下行綫封閉：拖列車到對面路軌', 'warn'));
      s.at(330, () => {
        s.setClosed('bridgeDN', false);
        s.alert('下行綫重開，回復雙線行車', 'good');
      });
    },
  },
  {
    id: 'l10', num: 10, title: '終極繁忙時間', brief: '繁忙時間大考驗：讓路、壞車、散場潮、幕門故障一齊嚟。',
    dur: 600, run: { A: 5, T: 7 }, depot: { A: 3, T: 3 },
    feat: { dispatch: true, rescue: '*', turnback: true, withdraw: true }, prio: 0,
    demand: () => 1.15, clock: [17, 20],
    stars: [41750, 54450, 65350],
    script: (s) => {
      s.at(1.5, () => s.alert('繁忙時間開始，全綫戒備'));
      every(s, 40, 560, 105, (i) => s.faultRandom(i % 2 ? 'A' : 'T'));
      every(s, 75, 560, 120, (i) => s.psdFault(i % 2 ? 'OLY' : 'NAC'));
      every(s, 110, 560, 130, () => s.alarmRandom());
      for (const t of [150, 330, 500]) {
        s.at(t, () => s.wave('AWE', 'A', 0, 150, 22, 20, '博覽館散場人潮即將湧到月台'));
      }
      s.at(380, () => s.disneyWave(520, 60, 25, '迪士尼煙花完場：人潮經迪士尼綫湧往欣澳'));
    },
  },
  // ------------------------------------------------------------ specials
  {
    id: 's1998', num: 11, special: '1998', title: '1998 青衣道岔撞毀', brief: '荔景至青衣下行綫封閉：單線雙程行車，或安排東涌綫青衣折返。',
    dur: 540, run: { A: 4, T: 6 }, depot: { A: 1, T: 2 },
    feat: { signals: ['LAK_T', 'TSYW_UP', 'TSY_T'], turnback: true, dispatch: true }, prio: 0.3,
    demand: () => 1.0, clock: [10, 13],
    stars: [23050, 30100, 36100],
    script: (s) => {
      s.setClosed('lakDN', true);
      s.at(1.5, () => s.alert('青衣道岔損毀：荔景至青衣下行綫封閉', 'warn'));
    },
  },
  {
    id: 's2015', num: 12, special: '2015', title: '2015 躉船撞汲水門大橋', brief: '大橋全封：列車青衣折返。重開後，車廠空車全數出動接走滯留乘客。',
    dur: 540, run: { A: 3, T: 4 }, depot: { A: 4, T: 5 },
    posA: ['HOK_ap-', 'AD_KOW', 'AU_TSY', 'AU_KOW'],
    posT: ['HOK_dp', 'TD_KOW', 'TD_NAC', 'TD_LAK', 'TU_LAK', 'TU_NAC', 'TU_OLY', 'TU_KOW'],
    feat: { turnback: true, depotLocked: true }, prio: 0,
    demand: () => 1.1, clock: [19.5, 22.5],
    stars: [26400, 34450, 41350],
    script: (s) => {
      s.setClosed('bridgeDN', true);
      s.setClosed('bridgeUP', true);
      // nothing can cross: Lantau stations and the outbound platforms at Tsing Yi are cut off
      for (const id of ['SUN', 'TUC', 'AIR', 'AWE', 'TSYA1', 'TSYT1']) s.suspended.add(id);
      s.at(1.5, () => s.alert('躉船撞橋：汲水門大橋全封，列車青衣折返', 'warn'));
      s.at(190, () => {
        s.setClosed('bridgeDN', false);
        s.setClosed('bridgeUP', false);
        s.feat = { dispatch: true, rescue: '*' };
        s.crowd.TUC.T[0] += 260;
        s.crowd.AIR.A[0] += 110;
        s.crowd.AWE.A[0] += 60;
        s.crowd.SUN.T[0] += 80;
        s.alert('大橋重開！車廠空車全數出動', 'good');
      });
      s.at(270, () => s.suspended.clear());
    },
  },
  {
    id: 'smis', num: 13, special: 'misroute', title: '東涌綫誤入機鐵軌', brief: '2007／2015／2023：人手扳道岔。點擊分岔口，確保每列車行啱軌，零誤入。',
    dur: 420, run: { A: 5, T: 7 }, depot: { A: 1, T: 1 }, feat: { points: true }, prio: 0,
    demand: () => 0.9, clock: [7.5, 10.5],
    stars: [24800, 32350, 38850],
    script: (s) => s.at(1.5, () => s.alert('點分岔口扳道：青色往機場，橙色往東涌', 'warn')),
  },
];
