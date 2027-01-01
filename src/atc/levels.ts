// Shifts for the two positions. Air: approach control. Ground: surface movement control.

import type { LevelDef } from './base';
import type { AirSim, Storm } from './air';
import type { GroundSim } from './ground';
import { FIELD } from './field';

const storm = (s: AirSim, x: number, y: number, r: number, vx: number, vy: number, life: number) => {
  const q: Storm = { x, y, r, vx, vy, seed: s.rand() * 99, until: s.t + life };
  s.storms.push(q);
};

const AIR: LevelDef[] = [
  {
    id: 'a1', pos: 'air', num: 1, title: '安排落地', brief: '航班由四面飛嚟，到等候點盤旋。把航機拖到跑道，就會排隊落地，間距自動保持。',
    dur: 420, clock: [9, 10.5], arr: 7, dep: 0, rw: ['A', 'X', 'A'], waiting: 2, mix: { S: 0, H: 0.3 },
    stars: [4800, 6250, 7500],
    script: (s: AirSim) => s.at(1.5, () => s.alert('把航機拖到跑道安排落地')),
    hint: (s: AirSim) => {
      if (s.hintDone >= 2) return null;
      const p = s.planes.find((q) => s.orderable(q) && q.st !== 'final');
      return p ? { from: p, to: s.thr(0).p } : null;
    },
  },
  {
    id: 'a2', pos: 'air', num: 2, title: '放行起飛', brief: '畫面下方係等候起飛嘅航班。把航班條拖到中跑道起飛；北跑道專責落地。',
    dur: 420, clock: [8, 9.5], arr: 4.5, dep: 6.5, rw: ['A', 'D', 'X'], waiting: 1, mix: { S: 0, H: 0.35 },
    stars: [8250, 10750, 12900],
    script: (s: AirSim) => s.at(1.5, () => s.alert('把下方嘅航班條拖到中跑道起飛')),
    hint: (s: AirSim) => (s.hintDone < 2 && s.strips.length ? { from: 'strip', to: s.thr(1).p } : null),
  },
  {
    id: 'a3', pos: 'air', num: 3, title: '三跑道運作', brief: '北跑道落地、中跑道起飛、南跑道升降混用。邊條跑道快，就排去邊條。',
    dur: 480, clock: [13, 15], arr: 9, dep: 8.5, rw: ['A', 'D', 'M'], waiting: 3, mix: { S: 0.03 },
    stars: [17200, 22450, 26950],
    script: (s: AirSim) => s.at(1.5, () => s.alert('三跑道齊開：南跑道可以升降混用')),
  },
  {
    id: 'a4', pos: 'air', num: 4, title: '尾流間距', brief: '大型機後面跟細機要隔得遠啲。把同一級別嘅航機排埋一齊，跑道先用得盡。機身旁邊 S 係 A380，H 係重型。',
    dur: 480, clock: [5.5, 7], arr: 6.6, dep: 3, rw: ['A', 'D', 'X'], waiting: 5, mix: { S: 0.16, H: 0.3 },
    stars: [8950, 11650, 14000],
    script: (s: AirSim) => s.at(1.5, () => s.alert('留意尾流：S 同 H 後面嘅細機要等耐啲')),
  },
  {
    id: 'a5', pos: 'air', num: 5, title: '雷暴繞飛', brief: '雷暴壓住進場路線。把航機拖到空白位置，佢就會飛去嗰度，繞過雷暴先落地。',
    dur: 480, clock: [14, 16], arr: 8, dep: 5, rw: ['A', 'D', 'M'], waiting: 2,
    stars: [11700, 15300, 18350],
    script: (s: AirSim) => {
      s.at(1.5, () => s.alert('雷暴逼近：拖到空白位置可以繞飛', 'warn'));
      s.at(3, () => storm(s, -24, 20, 7, 0.09, -0.01, 230));
      s.at(60, () => storm(s, 14, 52, 7.5, -0.07, -0.08, 260));
      s.at(190, () => storm(s, -30, 34, 8, 0.12, -0.02, 240));
      s.at(300, () => storm(s, 26, 38, 7, -0.1, -0.06, 180));
    },
  },
  {
    id: 'a6', pos: 'air', num: 6, title: '緊急求助', brief: '有航班求助時先點擊佢，消防救護會待命，再拖到跑道優先落地，其他航班會自動讓位。',
    dur: 480, clock: [19, 21], arr: 8.5, dep: 7, rw: ['A', 'D', 'M'], waiting: 2,
    stars: [15200, 19800, 23750],
    script: (s: AirSim) => {
      s.every(22, 440, 52, (i) => s.emergency((i % 3) as 0 | 1 | 2));
      s.every(70, 440, 95, () => s.shear());
    },
  },
  {
    id: 'a7', pos: 'air', num: 7, title: '轉風向', brief: '風向一轉，就要調轉跑道方向。點擊風向標轉向；未入最後階段嘅航機會返去等候點，要重新安排。',
    dur: 480, clock: [15, 17], arr: 8, dep: 7, rw: ['A', 'D', 'M'], waiting: 2,
    stars: [13800, 18050, 21650],
    script: (s: AirSim) => {
      s.at(95, () => s.turnWind(25));
      s.at(240, () => s.turnWind(7));
      s.at(370, () => s.turnWind(25));
      s.every(40, 450, 80, () => s.shear());
    },
  },
  {
    id: 'a8', pos: 'air', num: 8, title: '終極繁忙時間', brief: '傍晚高峰：雷暴、緊急求助、跑道檢查同轉風向一齊嚟。',
    dur: 540, clock: [17.5, 20.5], arr: 9.3, dep: 8.5, rw: ['A', 'D', 'M'], waiting: 3, mix: { S: 0.07 },
    stars: [16500, 21550, 25850],
    script: (s: AirSim) => {
      s.at(1.5, () => s.alert('傍晚高峰：全部跑道滿載'));
      s.at(30, () => storm(s, -28, 26, 7, 0.1, 0, 220));
      s.at(260, () => storm(s, 24, 44, 7.5, -0.1, -0.06, 220));
      s.every(50, 500, 88, (i) => s.emergency((i % 3) as 0 | 1 | 2));
      s.at(150, () => s.closeRunway(2, 40, '跑道檢查'));
      s.at(310, () => s.turnWind(25));
      s.at(430, () => s.closeRunway(0, 30, '跑道有異物'));
    },
  },
  {
    id: 'a1998', pos: 'air', num: 21, special: '1998', title: '1998 新機場啟用', brief: '改編自 1998 年 7 月赤鱲角啟用初期：只有一條跑道，升降全部要夾埋一齊。',
    dur: 480, clock: [9, 12], arr: 3.9, dep: 3.9, rw: ['X', 'X', 'M'], waiting: 3, mix: { H: 0.6, S: 0 },
    stars: [7200, 9350, 11250],
    script: (s: AirSim) => s.at(1.5, () => s.alert('單跑道運作：把起飛插入落地之間')),
  },
  {
    id: 'a2018', pos: 'air', num: 22, special: '颱風後', title: '颱風過後大恢復', brief: '十號風球過後重開機場，積壓航班一次過湧入。當時只有兩條跑道。',
    dur: 540, clock: [6, 12], arr: 5.8, dep: 8, rw: ['X', 'A', 'D'], waiting: 8, mix: { S: 0.05 },
    stars: [14100, 18400, 22050],
    script: (s: AirSim) => {
      s.at(1.5, () => s.alert('機場重開：積壓航班湧入', 'warn'));
      s.every(60, 480, 110, () => s.shear());
      s.at(150, () => s.emergency(2));
      s.at(330, () => s.emergency(0));
    },
  },
  {
    id: 'aday', pos: 'air', num: 30, special: 'day', title: '全日模式', brief: '由凌晨五點到午夜。航班量跟時間變化，早、午、晚高峰要用盡三條跑道。',
    dur: 1200, clock: [5, 24], arr: 8, dep: 7.5, rw: ['A', 'D', 'M'], waiting: 2, daily: true,
    stars: [38250, 49850, 59850],
    script: (s: AirSim) => {
      s.at(1.5, () => s.alert('早班航機陸續抵港'));
      s.at(330, () => storm(s, -28, 24, 7, 0.09, 0, 240));
      s.at(560, () => s.turnWind(25));
      s.at(700, () => s.closeRunway(0, 40, '例行檢查'));
      s.at(820, () => storm(s, 26, 42, 7.5, -0.09, -0.06, 240));
      s.at(960, () => s.turnWind(7));
      s.every(140, 1120, 190, (i) => s.emergency((i % 3) as 0 | 1 | 2));
    },
  },
];

const GROUND: LevelDef[] = [
  {
    id: 'g1', pos: 'ground', num: 1, title: '安排停機位', brief: '航機落地後會喺跑道出口等。把佢拖到有空位嘅客運大樓，就會自動滑行泊位。',
    dur: 420, clock: [6, 7.5], arr: 6, dep: 0, rw: ['A', 'D', 'X'], parked: 0, autoDep: true, mix: { S: 0, H: 0.3, cargo: 0 }, noStands: ['CGO', 'REM'],
    stars: [6650, 8650, 10400],
    script: (s: GroundSim) => s.at(1.5, () => s.alert('把落地航機拖到客運大樓')),
    hint: (s: GroundSim) => {
      if (s.hintDone >= 2) return null;
      const c = s.craft.find((q) => q.arr && !q.stand && (q.st === 'taxi' || q.st === 'land'));
      const g = FIELD.groups[0];
      return c ? { from: c, to: g } : null;
    },
  },
  {
    id: 'g2', pos: 'ground', num: 2, title: '推出起飛', brief: '停機位上亮橙色嘅航機已經準備好。把佢拖到跑道尾推出。唔好一次過推太多，排隊好燒油。',
    dur: 420, clock: [8, 9.5], arr: 4.5, dep: 0, rw: ['A', 'D', 'X'], parked: 11, mix: { S: 0, H: 0.3, cargo: 0 }, noStands: ['CGO', 'REM'],
    stars: [5900, 7700, 9250],
    script: (s: GroundSim) => s.at(1.5, () => s.alert('把準備好嘅航機拖到中跑道')),
    hint: (s: GroundSim) => {
      if (s.hintDone >= 2) return null;
      const c = s.craft.find((q) => s.canPick(q) && !q.arr && q.st === 'stand');
      const z = c ? s.zones(c.id)[0] : null;
      return c && z ? { from: c, to: z } : null;
    },
  },
  {
    id: 'g3', pos: 'ground', num: 3, title: '客機同貨機', brief: '南跑道開埋：貨機去南面貨運站，A380 要大機位，唔可以泊外圍。',
    dur: 480, clock: [13, 15], arr: 8, dep: 0, rw: ['A', 'D', 'M'], parked: 12, mix: { S: 0.08, cargo: 0.22 },
    stars: [12700, 16550, 19850],
    script: (s: GroundSim) => s.at(1.5, () => s.alert('貨機泊貨運站，用南跑道起飛')),
  },
  {
    id: 'g4', pos: 'ground', num: 4, title: '停機位爆滿', brief: '早機湧到，停機位差唔多滿。快啲推出準備好嘅航機，先有位俾落地嗰啲。',
    dur: 480, clock: [6, 8], arr: 9, dep: 0, rw: ['A', 'D', 'M'], parked: 21, mix: { S: 0.05, H: 0.5, cargo: 0.14 },
    stars: [14750, 19250, 23100],
    script: (s: GroundSim) => s.at(1.5, () => s.alert('停機位將滿：盡快推出準備好嘅航機', 'warn')),
  },
  {
    id: 'g5', pos: 'ground', num: 5, title: '壞機塞路', brief: '有航機壞喺滑行道，點擊佢派拖車。跑道有異物就點擊跑道派場務車。',
    dur: 480, clock: [15, 17], arr: 8, dep: 0, rw: ['A', 'D', 'M'], parked: 14,
    stars: [13200, 17250, 20700],
    script: (s: GroundSim) => {
      s.every(25, 440, 42, () => s.breakdown());
      s.at(120, () => s.debris(1));
      s.at(270, () => s.debris(2));
      s.at(390, () => s.debris(0));
    },
  },
  {
    id: 'g6', pos: 'ground', num: 6, title: '紅色閃電', brief: '紅色閃電警告生效時停機坪停工：唔可以推出，亦唔可以上落客貨。趁警告之間嘅空檔疏導。',
    dur: 480, clock: [14, 16.5], arr: 7.5, dep: 0, rw: ['A', 'D', 'M'], parked: 14,
    stars: [13050, 17000, 20400],
    script: (s: GroundSim) => {
      s.at(50, () => s.lightning(32));
      s.at(150, () => s.lightning(38));
      s.at(275, () => s.lightning(42));
      s.at(390, () => s.lightning(26));
      s.every(30, 440, 90, () => s.medical());
    },
  },
  {
    id: 'g7', pos: 'ground', num: 7, title: '中跑道維修', brief: '中跑道封閉維修，全部起飛迫去南跑道，要同落地航機爭位。控制推出節奏。',
    dur: 480, clock: [1, 4], arr: 5, dep: 0, rw: ['A', 'X', 'M'], parked: 13, mix: { cargo: 0.24, S: 0.02 },
    stars: [7850, 10250, 12300],
    script: (s: GroundSim) => {
      s.at(1.5, () => s.alert('中跑道維修：全部用南跑道起飛', 'warn'));
      s.every(60, 440, 95, () => s.breakdown());
    },
  },
  {
    id: 'g8', pos: 'ground', num: 8, title: '終極繁忙時間', brief: '傍晚高峰：停機位緊張、壞機、跑道異物、閃電同病人一齊嚟。',
    dur: 540, clock: [17.5, 20.5], arr: 9.5, dep: 0, rw: ['A', 'D', 'M'], parked: 19, mix: { S: 0.07, cargo: 0.15 },
    stars: [16450, 21450, 25750],
    script: (s: GroundSim) => {
      s.at(1.5, () => s.alert('傍晚高峰：全場滿載'));
      s.every(40, 500, 62, () => s.breakdown());
      s.every(55, 500, 100, () => s.medical());
      s.at(140, () => s.debris(2));
      s.at(230, () => s.lightning(32));
      s.at(380, () => s.debris(1));
      s.at(450, () => s.lightning(25));
    },
  },
  {
    id: 'g1998', pos: 'ground', num: 21, special: '1998', title: '1998 新機場啟用', brief: '改編自 1998 年 7 月啟用初期：得一條南跑道，冇中場客運廊，貨運站又混亂。',
    dur: 480, clock: [9, 12], arr: 3, dep: 0, rw: ['X', 'X', 'M'], parked: 11, mix: { H: 0.6, S: 0, cargo: 0.22 }, noStands: ['MID', 'T1N'],
    stars: [3950, 5150, 6150],
    script: (s: GroundSim) => {
      s.at(1.5, () => s.alert('啟用初期：只有一條跑道，停機位有限'));
      s.every(50, 440, 80, () => s.breakdown());
    },
  },
  {
    id: 'gday', pos: 'ground', num: 30, special: 'day', title: '全日模式', brief: '由凌晨五點到午夜。早、晚高峰停機位最緊張，中間要留意天氣同壞機。',
    dur: 1200, clock: [5, 24], arr: 8, dep: 0, rw: ['A', 'D', 'M'], parked: 15, daily: true,
    stars: [34100, 44500, 53350],
    script: (s: GroundSim) => {
      s.at(1.5, () => s.alert('早班航機陸續抵港'));
      s.every(90, 1150, 120, () => s.breakdown());
      s.every(130, 1150, 210, () => s.medical());
      s.at(380, () => s.debris(0));
      s.at(600, () => s.lightning(40));
      s.at(760, () => s.debris(1));
      s.at(880, () => s.lightning(35));
      s.at(1000, () => s.debris(2));
    },
  },
];

export const LEVELS: LevelDef[] = [...AIR, ...GROUND];
