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


type DayWave = [st: string, line: 'A' | 'T', dir: 0 | 1, amount: number, text: string];

/**
 * All-day mode: one shift from the first train to the last. Demand follows the clock, so the
 * fleet has to grow for the two peaks and shrink in between and at night: every train left
 * out when it is not needed costs money, every one missing when it is leaves platforms full.
 */
const allDay = (
  net: NonNullable<LevelDef['net']>, id: string, depotName: string,
  run: { A: number; T: number }, depot: { A: number; T: number },
  am: DayWave[], pm: DayWave[], stars: [number, number, number], npc?: number,
): LevelDef => {
  const dur = 1200;
  const clock: [number, number] = [5.5, 25];
  const at = (h: number) => ((h - clock[0]) / (clock[1] - clock[0])) * dur;
  return {
    id, net, num: 20, special: 'day', title: '全日模式',
    brief: `由頭班車到尾班車。早上由${depotName}出車，繁忙時間加車，非繁忙時間和深夜把列車拖回車廠慳成本。`,
    dur, run, depot, feat: { dispatch: true, rescue: '*', turnback: true }, prio: 0, npc,
    demand: () => 1.0, clock,
    stars,
    script: (s) => {
      s.at(1.5, () => s.alert('頭班車：把列車由車廠拖到正綫'));
      s.at(at(6.9), () => s.alert('早上繁忙時間將至：加車', 'warn'));
      s.at(at(9.75), () => s.alert('繁忙時間過咗：把多餘列車拖回車廠慳成本', 'good'));
      s.at(at(16.75), () => s.alert('傍晚繁忙時間將至：加車', 'warn'));
      s.at(at(20), () => s.alert('繁忙時間過咗：可以收車', 'good'));
      s.at(at(23), () => s.alert('深夜：逐步收車，留少量列車行尾班', 'info'));
      every(s, at(7.1), at(9.4), 34, (i) => {
        const w = am[i % am.length];
        s.wave(w[0], w[1], w[2], w[3], 24, 36, w[4]);
      });
      every(s, at(17.1), at(19.6), 34, (i) => {
        const w = pm[i % pm.length];
        s.wave(w[0], w[1], w[2], w[3], 24, 36, w[4]);
      });
      // the odd failure through the day
      for (const h of [8.2, 12.6, 15.4, 18.3, 21.5]) s.at(at(h), () => s.faultRandom(null));
      for (const h of [7.6, 10.8, 14.2, 17.7, 19.2, 22.4]) s.at(at(h), () => s.alarmRandom());
    },
  };
};

export const LEVELS: LevelDef[] = [
  {
    id: 'l1', num: 1, title: '晨早出廠', brief: '把列車由小蠔灣車廠拖到正綫，開出頭班車。',
    dur: 480, run: { A: 0, T: 0 }, depot: { A: 5, T: 7 }, feat: { dispatch: true },
    demand: () => 1.0, clock: [6, 9],
    stars: [4800, 6250, 7500],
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
    stars: [41100, 42950, 44550],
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
    id: 'l3', num: 3, title: '空車救場', brief: '早上繁忙時間，東涌、青衣月台往香港人潮湧現，把車廠的空車直接拖去救場。',
    dur: 480, run: { A: 5, T: 6 }, depot: { A: 2, T: 4 }, parked: 'T', feat: { rescue: ['TUC', 'TSY'] }, prio: 0,
    demand: () => 1.0, clock: [7, 10],
    stars: [31400, 39200, 45850],
    script: (s) => {
      s.at(1.5, () => s.alert('把空車由車廠拖到迫爆的車站救場'));
      // as in the real morning peak: extra trains for the city start from Tung Chung and Tsing Yi
      every(s, 12, 420, 50, (i) => {
        if (i % 2 === 0) s.wave('TUC', 'T', 0, 520, 26, 25, '東涌站往香港人潮將至');
        else s.wave('TSY', 'T', 0, 480, 26, 45, '青衣站往香港人潮將至');
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming[0];
      if (!inc) return null;
      return depotHint(s, inc.line, s.sidePos(inc.st, inc.dir));
    },
  },
  {
    id: 'l4', num: 4, title: '壞車清客回廠', brief: '把故障列車拖到下一站清客，再拖回車廠，然後出車補位。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 2, T: 2 }, parked: 'T', feat: { dispatch: true }, prio: 0,
    demand: () => 1.15, clock: [9, 12],
    stars: [19400, 25300, 30350],
    script: (s) => every(s, 20, 490, 62, (i) => s.faultRandom(i % 3 === 1 ? 'A' : 'T')),
  },
  {
    id: 'l5', num: 5, title: '月台幕門故障', brief: '奧運、南昌幕門故障，點擊派人搶修，再用空車疏導。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 }, parked: 'T', feat: { rescue: '*' }, prio: 0,
    demand: () => 1.3, clock: [13, 16],
    stars: [26450, 34550, 41450],
    script: (s) => every(s, 18, 500, 48, (i) => s.psdFault(i % 2 ? 'NAC' : 'OLY')),
  },
  {
    id: 'l6', num: 6, title: '乘客緊急掣', brief: '列車上有人按緊急掣，點擊列車派員處理，別讓後面塞車。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 }, parked: 'T', feat: { rescue: '*' }, prio: 0,
    demand: () => 1.0, clock: [16.5, 19.5],
    stars: [27950, 36450, 43700],
    script: (s) => every(s, 15, 510, 30, () => s.alarmRandom()),
  },
  {
    id: 'l7', num: 7, title: '八號風球・青馬限速', brief: '大橋每個方向只准一列車。把東涌綫拖到青衣折返，讓機場快綫先行。',
    dur: 540, run: { A: 5, T: 7 }, depot: { A: 1, T: 3 },
    feat: { turnback: true, signals: ['TSY_T', 'TSY_A', 'SUN_UP', 'SUN_A'], dispatch: true }, prio: 0.5,
    demand: () => 1.3, clock: [14, 17],
    stars: [18250, 22900, 26900],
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
    stars: [31200, 34750, 37850],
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
    stars: [14100, 18400, 22050],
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
    stars: [34900, 45500, 54600],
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
    stars: [18000, 23450, 28150],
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
    stars: [20700, 27000, 32400],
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
    stars: [20500, 26750, 32100],
    script: (s) => s.at(1.5, () => s.alert('點分岔口扳道：青色往機場，橙色往東涌', 'warn')),
  },
  // ------------------------------------------------------------ East Rail Line
  {
    id: 'e1', net: 'eal', num: 1, title: '晨早出廠', brief: '把列車由何東樓車廠拖到正綫，開出東鐵綫頭班車。羅湖、落馬洲兩個方向都要有車。',
    dur: 480, run: { A: 0, T: 0 }, depot: { A: 4, T: 6 }, feat: { dispatch: true }, prio: 0,
    demand: () => 1.0, clock: [5.5, 8.5],
    stars: [28200, 36800, 44150],
    script: (s) => {
      s.at(1.5, () => s.alert('把列車由何東樓車廠拖到正綫出車'));
    },
    hint: (s) => (s.hintDone < 3 ? depotHint(s, null, s.hintDone % 2 ? NET.zoneDn : NET.zoneUp) : null),
  },
  {
    id: 'e2', net: 'eal', num: 2, title: '口岸人潮', brief: '假期晚上，羅湖、落馬洲入境人潮一浪接一浪。把車廠的空車直接拖去口岸接人。',
    dur: 480, run: { A: 3, T: 6 }, depot: { A: 4, T: 6 }, feat: { rescue: ['LOW', 'LMC'] }, prio: 0,
    demand: () => 0.9, clock: [18, 21],
    stars: [75300, 82900, 89400],
    script: (s) => {
      s.at(1.5, () => s.alert('把空車由車廠拖到羅湖或落馬洲接人'));
      every(s, 12, 430, 40, (i) => {
        if (i % 3 === 2) s.wave('LMC', 'A', 0, 520, 26, 50, '落馬洲口岸：入境人潮將至');
        else s.wave('LOW', 'T', 0, 760, 26, 50, '羅湖口岸：入境人潮將至');
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming[0];
      if (!inc) return null;
      return depotHint(s, inc.line, s.sidePos(inc.st, inc.dir));
    },
  },
  {
    id: 'e3', net: 'eal', num: 3, title: '賽馬日', brief: '沙田馬場散場。點擊沙田北面及大學南面的道岔，安排列車「經馬場」或「經火炭」，兩邊月台都不能迫爆。',
    dur: 480, run: { A: 4, T: 7 }, depot: { A: 1, T: 2 }, feat: { race: true, points: ['P_RACN', 'P_RACS'] }, prio: 0,
    demand: () => 0.9, clock: [16.5, 19.5],
    stars: [81500, 93300, 103350],
    script: (s) => {
      s.at(1.5, () => s.alert('賽馬日：點擊道岔，安排列車經馬場或經火炭'));
      every(s, 14, 430, 48, (i) => {
        if (i % 4 === 3) s.wave('RAC', 'T', 1, 200, 26, 30, '馬場站：往羅湖、落馬洲人潮將至');
        else s.wave('RAC', 'T', 0, 300, 28, 30, '馬場站：往金鐘人潮將至');
      });
    },
  },
  {
    id: 'e4', net: 'eal', num: 4, title: '壞車清客回廠', brief: '把故障列車拖到下一站清客，再拖回何東樓車廠，然後出車補位。',
    dur: 540, run: { A: 5, T: 9 }, depot: { A: 2, T: 3 }, parked: 'T', feat: { dispatch: true }, prio: 0,
    demand: () => 1.0, clock: [9, 12],
    stars: [52300, 68200, 81850],
    script: (s) => every(s, 20, 490, 60, (i) => s.faultRandom(i % 3 === 1 ? 'A' : 'T')),
  },
  {
    id: 'e5', net: 'eal', num: 5, title: '過海繁忙時間', brief: '早上往金鐘方向最迫：大圍（屯馬綫轉車）、九龍塘（觀塘綫轉車）、沙田月台人潮湧現，用空車救場或把列車拖回去接人。',
    dur: 540, run: { A: 4, T: 7 }, depot: { A: 3, T: 5 }, parked: 'T', feat: { rescue: ['TAW', 'KOT', 'SHT'] }, prio: 0,
    demand: () => 0.95, clock: [7.25, 10.25],
    stars: [111300, 128650, 143500],
    script: (s) => {
      s.at(1.5, () => s.alert('過海繁忙時間：留意大圍、九龍塘、沙田往金鐘月台'));
      every(s, 14, 480, 46, (i) => {
        const k = i % 3;
        if (k === 0) s.wave('TAW', 'T', 0, 700, 26, 40, '大圍站：屯馬綫轉車人潮將至');
        else if (k === 1) s.wave('KOT', 'T', 0, 660, 26, 40, '九龍塘站：觀塘綫轉車人潮將至');
        else s.wave('SHT', 'T', 0, 660, 26, 40, '沙田站：往金鐘人潮將至');
      });
    },
  },
  {
    id: 'e6', net: 'eal', num: 6, title: '乘客緊急掣', brief: '列車上有人按緊急掣，點擊列車派員處理。沙田站有兩組月台，後面的列車會自動改用另一個月台。',
    dur: 540, run: { A: 5, T: 9 }, depot: { A: 2, T: 3 }, parked: 'T', feat: { rescue: '*' }, prio: 0,
    demand: () => 0.95, clock: [16.5, 19.5],
    stars: [63550, 82850, 99450],
    script: (s) => {
      every(s, 15, 510, 30, () => s.alarmRandom());
      every(s, 90, 480, 150, () => s.faultRandom('T'));
    },
  },
  {
    id: 'e7', net: 'eal', num: 7, title: '北上高峰・大埔墟折返', brief: '周末早上大批乘客北上過關。把列車改往較迫的口岸，並用「大埔墟折返」「旺角東折返」加密市區班次。',
    dur: 540, run: { A: 3, T: 7 }, depot: { A: 3, T: 5 }, feat: { turnback: true, rescue: '*', dispatch: true }, prio: 0,
    demand: () => 0.95, clock: [8.5, 11.5],
    stars: [104200, 114900, 124100],
    script: (s) => {
      s.at(1.5, () => s.alert('北上高峰：把列車拖到羅湖或落馬洲可改變目的地'));
      every(s, 14, 480, 40, (i) => {
        const k = i % 4;
        if (k === 0) s.wave('KOT', 'T', 1, 660, 26, 40, '九龍塘站：北上人潮將至');
        else if (k === 1) s.wave('SHS', 'T', 1, 600, 26, 40, '上水站：過關人潮將至');
        else if (k === 2) s.wave('TAW', 'T', 1, 640, 26, 40, '大圍站：北上人潮將至');
        else s.wave('LMC', 'A', 0, 480, 26, 45, '落馬洲口岸：入境人潮將至');
      });
    },
  },
  {
    id: 'e8', net: 'eal', num: 8, title: '終極大考驗', brief: '賽馬日傍晚繁忙時間：馬場散場、口岸入境人潮、壞車、緊急掣同時出現。',
    dur: 600, run: { A: 5, T: 9 }, depot: { A: 3, T: 4 }, parked: 'T',
    feat: { dispatch: true, race: true, points: ['P_RACN', 'P_RACS'], rescue: '*', turnback: true }, prio: 0,
    demand: () => 0.95, clock: [17, 20],
    stars: [77450, 101000, 121200],
    script: (s) => {
      s.at(1.5, () => s.alert('賽馬日繁忙時間：留意馬場、口岸及故障列車'));
      every(s, 16, 560, 58, (i) => {
        const k = i % 3;
        if (k === 0) s.wave('RAC', 'T', 0, 460, 28, 30, '馬場站：往金鐘人潮將至');
        else if (k === 1) s.wave('LOW', 'T', 0, 520, 26, 45, '羅湖口岸：入境人潮將至');
        else s.wave('LMC', 'A', 0, 340, 26, 45, '落馬洲口岸：入境人潮將至');
      });
      every(s, 40, 540, 95, (i) => s.faultRandom(i % 2 ? 'A' : 'T'));
      every(s, 25, 560, 60, () => s.alarmRandom());
    },
  },
  {
    id: 'e2019', net: 'eal', num: 11, special: '2019', title: '2019 紅磡出軌',
    brief: '改編自 2019 年 9 月 17 日紅磡站列車出軌（當時未有過海段）：旺角東以南暫停，把每列南行列車拖到「旺角東折返」。',
    dur: 540, run: { A: 4, T: 7 }, depot: { A: 2, T: 3 },
    posA: ['DN_KOT', 'DN_SHT', 'DN_TAP', 'LMC_ap-', 'UP_FAN', 'UP_UNI', 'UP_TAW'],
    posT: ['DN_TAW', 'DN_FOT', 'DN_UNI', 'DN_TWO', 'DN_SHS', 'LOW_ap-', 'UP_SHS', 'UP_TWO', 'UP_TAP', 'UP_FOT', 'UP_SHT', 'UP_KOT'],
    feat: { turnback: true, rescue: '*' }, prio: 0,
    demand: () => 1.0, clock: [8.5, 11.5],
    stars: [57500, 75000, 90000],
    script: (s) => {
      s.setClosed('huhDN', true);
      s.setClosed('huhUP', true);
      // nothing runs south of Mong Kok East
      for (const id of ['ADM', 'EXC', 'HUH', 'MKKT0']) s.suspended.add(id);
      s.at(1.5, () => s.alert('紅磡站列車出軌：旺角東以南暫停，列車旺角東折返', 'warn'));
      every(s, 30, 500, 70, (i) => {
        if (i % 2) s.wave('KOT', 'T', 1, 420, 26, 35, '九龍塘站：改道乘客湧至');
        else s.wave('MKK', 'T', 1, 420, 26, 35, '旺角東站：改道乘客湧至');
      });
    },
  },
  {
    id: 'e2022', net: 'eal', num: 12, special: '2022', title: '2022 過海段通車日',
    brief: '2022 年 5 月 15 日東鐵綫過海段通車，大批市民到金鐘、會展、紅磡試搭。用空車救場，保持全綫暢順。',
    dur: 540, run: { A: 4, T: 6 }, depot: { A: 4, T: 5 }, parked: 'T', feat: { rescue: '*', dispatch: true }, prio: 0,
    demand: () => 0.9, clock: [10, 13],
    stars: [80000, 90400, 99300],
    script: (s) => {
      s.at(1.5, () => s.alert('過海段通車日：金鐘、會展、紅磡人潮湧現'));
      every(s, 12, 500, 38, (i) => {
        const k = i % 4;
        if (k === 0) s.wave('ADM', 'T', 1, 820, 28, 45, '金鐘站：試搭過海段人潮將至');
        else if (k === 1) s.wave('HUH', 'T', 0, 600, 26, 45, '紅磡站：往金鐘人潮將至');
        else if (k === 2) s.wave('EXC', 'T', 1, 580, 26, 45, '會展站：北行人潮將至');
        else s.wave('HUH', 'T', 1, 600, 26, 45, '紅磡站：北行人潮將至');
      });
    },
  },
  // ------------------------------------------------------------ Tseung Kwan O Line
  {
    id: 'k1', net: 'tkl', num: 1, title: '晨早出廠', brief: '把列車由將軍澳車廠拖到正綫。橙色列車往寶琳，紫藍色列車往康城。',
    dur: 420, run: { A: 0, T: 0 }, depot: { A: 3, T: 5 }, feat: { dispatch: true }, prio: 0,
    demand: () => 1.0, clock: [5.75, 8.25],
    stars: [16400, 21400, 25700],
    script: (s) => {
      s.at(1.5, () => s.alert('把列車由將軍澳車廠拖到正綫出車'));
    },
    hint: (s) => (s.hintDone < 3 ? depotHint(s, null, s.hintDone % 2 ? NET.zoneDn : NET.zoneUp) : null),
  },
  {
    id: 'k2', net: 'tkl', num: 2, title: '寶琳定康城', brief: '兩個總站輪流出現人潮。把行駛中的列車拖到另一個總站，它就會改去那邊。',
    dur: 480, run: { A: 1, T: 7 }, depot: { A: 0, T: 0 }, feat: {}, prio: 0,
    demand: () => 0.9, clock: [17.5, 20.5],
    stars: [46400, 50250, 53600],
    script: (s) => {
      s.at(1.5, () => s.alert('把列車拖到寶琳或康城，可改變它的目的地'));
      every(s, 14, 430, 46, (i) => {
        if (i % 3 !== 2) s.wave('LHP', 'A', 0, 340, 26, 45, '康城站：往北角人潮將至');
        else s.wave('POA', 'T', 0, 380, 26, 45, '寶琳站：往北角人潮將至');
      });
    },
  },
  {
    id: 'k3', net: 'tkl', num: 3, title: '調景嶺轉車潮', brief: '觀塘綫乘客在調景嶺、油塘跨月台轉車。把車廠空車直接拖去救場。',
    dur: 480, run: { A: 2, T: 5 }, depot: { A: 2, T: 4 }, parked: 'T', feat: { rescue: ['TIK', 'YAT', 'TKO'] }, prio: 0,
    demand: () => 0.9, clock: [7.5, 10.5],
    stars: [59050, 60800, 62250],
    script: (s) => {
      s.at(1.5, () => s.alert('把空車由車廠拖到迫爆的車站救場'));
      every(s, 12, 430, 44, (i) => {
        const k = i % 3;
        if (k === 0) s.wave('TIK', 'T', 0, 560, 26, 40, '調景嶺站：往北角人潮將至');
        else if (k === 1) s.wave('YAT', 'T', 1, 520, 26, 40, '油塘站：往將軍澳人潮將至');
        else s.wave('TKO', 'T', 0, 520, 26, 40, '將軍澳站：往北角人潮將至');
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming[0];
      if (!inc) return null;
      return depotHint(s, inc.line, s.sidePos(inc.st, inc.dir));
    },
  },
  {
    id: 'k4', net: 'tkl', num: 4, title: '過海隧道壞車', brief: '把故障列車拖到下一站清客，再拖回將軍澳車廠；有人按緊急掣就點擊列車處理。',
    dur: 540, run: { A: 2, T: 6 }, depot: { A: 2, T: 3 }, parked: 'T', feat: { dispatch: true }, prio: 0,
    demand: () => 1.0, clock: [9, 12],
    stars: [22400, 29200, 35050],
    script: (s) => {
      every(s, 20, 490, 66, (i) => s.faultRandom(i % 3 === 1 ? 'A' : 'T'));
      every(s, 45, 500, 70, () => s.alarmRandom());
    },
  },
  {
    id: 'k5', net: 'tkl', num: 5, title: '終極繁忙時間', brief: '傍晚放工：兩個總站、調景嶺轉車潮、壞車同時出現，並可用「調景嶺折返」加密過海班次。',
    dur: 600, run: { A: 2, T: 6 }, depot: { A: 3, T: 4 }, parked: 'T',
    feat: { dispatch: true, rescue: '*', turnback: true }, prio: 0,
    demand: () => 1.0, clock: [17, 20],
    stars: [30550, 39900, 47850],
    script: (s) => {
      s.at(1.5, () => s.alert('繁忙時間：留意北角、油塘、調景嶺及兩個總站'));
      every(s, 14, 560, 44, (i) => {
        const k = i % 4;
        if (k === 0) s.wave('NOP', 'T', 1, 620, 28, 40, '北角站：放工人潮將至');
        else if (k === 1) s.wave('YAT', 'T', 1, 520, 26, 40, '油塘站：往將軍澳人潮將至');
        else if (k === 2) s.wave('LHP', 'A', 0, 420, 26, 45, '康城站：往北角人潮將至');
        else s.wave('TIK', 'T', 1, 520, 26, 40, '調景嶺站：往將軍澳人潮將至');
      });
      every(s, 40, 540, 100, (i) => s.faultRandom(i % 2 ? 'A' : 'T'));
      every(s, 30, 560, 75, () => s.alarmRandom());
    },
  },
  // ------------------------------------------------------------ Light Rail 614P / 615P
  {
    id: 'r1', net: 'lrt', num: 1, title: '晨早出車', brief: '把輕鐵由車廠拖到正綫。列車在兆康和屯門碼頭會自動由 614P 轉做 615P（或相反），一直循環。兩個方向都要有車。',
    dur: 420, run: { A: 0, T: 0 }, depot: { A: 0, T: 10 }, feat: { dispatch: true }, prio: 0, npc: 0.6,
    demand: () => 1.0, clock: [5.75, 8.25],
    stars: [5700, 7450, 8900],
    script: (s) => {
      s.at(1.5, () => s.alert('把輕鐵由車廠拖到正綫，兩個方向都要有車'));
    },
    hint: (s) => (s.hintDone < 3 ? depotHint(s, null, s.hintDone % 2 ? NET.zoneDn : NET.zoneUp) : null),
  },
  {
    id: 'r2', net: 'lrt', num: 2, title: '兆康轉車潮', brief: '屯馬綫乘客在兆康轉乘輕鐵，月台一浪接一浪。把車廠的空車直接拖到兆康救場。',
    dur: 480, run: { A: 4, T: 4 }, depot: { A: 0, T: 6 }, feat: { rescue: ['SIH', 'TOC'] }, prio: 0, npc: 0.8,
    demand: () => 0.9, clock: [17.5, 20.5],
    stars: [13950, 14750, 15450],
    script: (s) => {
      s.at(1.5, () => s.alert('把空車由車廠拖到兆康或市中心救場'));
      every(s, 12, 430, 42, (i) => {
        const k = i % 3;
        if (k === 0) s.wave('SIH', 'A', 0, 85, 24, 40, '兆康站：往市中心（614P）人潮將至');
        else if (k === 1) s.wave('SIH', 'T', 1, 85, 24, 40, '兆康站：往良景（615P）人潮將至');
        else s.wave('TOC', 'A', 1, 65, 24, 40, '市中心站：往兆康人潮將至');
      });
    },
    hint: (s) => {
      if (s.hintDone >= 2) return null;
      const inc = s.incoming[0];
      if (!inc) return null;
      return depotHint(s, null, s.sidePos(inc.st, inc.dir));
    },
  },
  {
    id: 'r3', net: 'lrt', num: 3, title: '車多塞路', brief: '路面已有太多輕鐵，連同 614、615、507、610、505 的列車（灰色，不能控制）一齊塞住月台。把多餘的列車拖回車廠，讓全綫行得順。',
    dur: 480, run: { A: 10, T: 12 }, depot: { A: 0, T: 0 }, feat: {}, prio: 0, npc: 1.6,
    posA: ['I_SHE', 'I_GOV', 'I_ONT', 'I_PUT', 'I_SAH', 'I_FUT', 'O_PRV', 'O_HFT', 'O_TOC', 'O_SLU', 'O_TMP'],
    posT: ['I_KEL', 'I_KIS', 'I_LEK', 'I_SHP', 'I_TSW', 'I_LUM', 'I_BUT', 'O_MEG', 'O_LRD', 'O_TST', 'O_MIK', 'O_SAW', 'O_TNK', 'O_CHC'],
    demand: () => 0.85, clock: [12, 15],
    stars: [14900, 15600, 16150],
    script: (s) => {
      s.at(1.5, () => s.alert('車太多反而塞車：把多餘的列車拖回車廠'));
    },
  },
  {
    id: 'r4', net: 'lrt', num: 4, title: '終極繁忙時間', brief: '放學放工：兆康、市中心、良景人潮，加上壞車、緊急掣和其他路綫的列車。車太少會迫爆，太多會塞車。',
    dur: 540, run: { A: 4, T: 5 }, depot: { A: 0, T: 6 }, feat: { dispatch: true, rescue: '*' }, prio: 0, npc: 1.1,
    demand: () => 1.0, clock: [16.5, 19.5],
    stars: [10700, 13950, 16750],
    script: (s) => {
      s.at(1.5, () => s.alert('繁忙時間：留意兆康、市中心及良景'));
      every(s, 14, 500, 40, (i) => {
        const k = i % 4;
        if (k === 0) s.wave('SIH', 'T', 1, 85, 24, 40, '兆康站：往良景（615P）人潮將至');
        else if (k === 1) s.wave('TOC', 'A', 1, 65, 24, 40, '市中心站：往兆康人潮將至');
        else if (k === 2) s.wave('SIH', 'A', 0, 85, 24, 40, '兆康站：往市中心（614P）人潮將至');
        else s.wave('LEK', 'T', 0, 55, 24, 40, '良景站：往兆康人潮將至');
      });
      every(s, 50, 500, 110, () => s.faultRandom(null));
      every(s, 30, 520, 70, () => s.alarmRandom());
    },
  },
  // ------------------------------------------------------------ all-day mode, one per network
  allDay('tcl', 'lday', '小蠔灣車廠', { A: 2, T: 3 }, { A: 5, T: 7 },
    [['TUC', 'T', 0, 480, '東涌站：返工人潮將至'], ['TSY', 'T', 0, 440, '青衣站：返工人潮將至'], ['NAC', 'T', 0, 380, '南昌站：返工人潮將至'],
      ['AIR', 'A', 0, 130, '機場站：早機抵港人潮將至']],
    [['HOK', 'T', 1, 560, '香港站：放工人潮將至'], ['KOW', 'T', 1, 420, '九龍站：放工人潮將至'], ['HOK', 'A', 1, 140, '香港站：晚機旅客將至'],
      ['NAC', 'T', 1, 380, '南昌站：放工人潮將至']], [46600, 60750, 72900]),
  allDay('eal', 'eday', '何東樓車廠', { A: 2, T: 4 }, { A: 4, T: 8 },
    [['SHS', 'T', 0, 520, '上水站：返工人潮將至'], ['TAP', 'T', 0, 520, '大埔墟站：返工人潮將至'], ['TAW', 'T', 0, 560, '大圍站：屯馬綫轉車人潮將至'],
      ['SHT', 'T', 0, 520, '沙田站：返工人潮將至'], ['KOT', 'T', 1, 480, '九龍塘站：北上人潮將至']],
    [['ADM', 'T', 1, 640, '金鐘站：放工人潮將至'], ['KOT', 'T', 1, 520, '九龍塘站：放工人潮將至'], ['LOW', 'T', 0, 520, '羅湖口岸：入境人潮將至'],
      ['HUH', 'T', 1, 480, '紅磡站：放工人潮將至'], ['LMC', 'A', 0, 360, '落馬洲口岸：入境人潮將至']], [106200, 138500, 166200]),
  allDay('tkl', 'kday', '將軍澳車廠', { A: 1, T: 2 }, { A: 3, T: 6 },
    [['POA', 'T', 0, 420, '寶琳站：返工人潮將至'], ['TKO', 'T', 0, 460, '將軍澳站：返工人潮將至'], ['LHP', 'A', 0, 320, '康城站：返工人潮將至'],
      ['TIK', 'T', 0, 480, '調景嶺站：轉車人潮將至']],
    [['NOP', 'T', 1, 560, '北角站：放工人潮將至'], ['YAT', 'T', 1, 460, '油塘站：放工人潮將至'], ['QUB', 'T', 1, 440, '鰂魚涌站：放工人潮將至'],
      ['TIK', 'T', 1, 460, '調景嶺站：轉車人潮將至']], [62500, 81500, 97800]),
  allDay('lrt', 'rday', '輕鐵車廠', { A: 2, T: 2 }, { A: 0, T: 12 },
    [['LEK', 'T', 0, 60, '良景站：返工返學人潮將至'], ['KIS', 'T', 0, 55, '建生站：返工返學人潮將至'], ['SAH', 'A', 1, 55, '新墟站：往兆康人潮將至'],
      ['BUT', 'T', 0, 55, '蝴蝶站：返工人潮將至'], ['TOC', 'A', 1, 65, '市中心站：往兆康人潮將至']],
    [['SIH', 'T', 1, 85, '兆康站：放工人潮（615P）將至'], ['SIH', 'A', 0, 85, '兆康站：放工人潮（614P）將至'], ['TOC', 'A', 0, 60, '市中心站：放工人潮將至'],
      ['FEP', 'T', 0, 55, '屯門碼頭站：人潮將至']], [30150, 39300, 47200], 1),
];
