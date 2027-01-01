// Shared by both positions (air and ground): clock, demand through the day, scoring,
// passenger mood, scripted events and the things the screen needs to know.

import { Pt, clamp, rng } from '../game/geom';

export type Cat = 'M' | 'H' | 'S'; // wake category: medium, heavy, super (A380)
export type Exit = 'E' | 'S' | 'W' | 'N';

export interface Flight {
  code: string;
  type: string;
  cat: Cat;
  cargo: boolean;
  /** passengers on board; for a freighter, its worth in the same units */
  pax: number;
  city: string;
  /** side of Hong Kong the flight comes from or leaves to */
  dir: Exit;
}

export interface Fx { x: number; y: number; text: string; color: string; t: number }

/** Something the player can drop an aircraft on. */
export interface Zone {
  key: string;
  x: number;
  y: number;
  label: string;
  /** extra line for the readout at the top: what will happen */
  note?: string;
  tone: 'land' | 'hold' | 'dep' | 'stand' | 'warn';
  /** runways in the air view sit close together: they open out under the finger */
  runway?: number;
  path?: () => Pt[] | null;
  exec: () => void;
}

export interface Tap { x: number; y: number; exec: () => void }

export interface Hint { from: Pt | 'strip'; to: Pt }

export interface LevelDef {
  id: string;
  pos: 'air' | 'ground';
  num: number;
  special?: string;
  title: string;
  brief: string;
  dur: number;
  clock: [number, number];
  /** arrivals and departures a minute at a demand of 1 */
  arr: number;
  dep: number;
  /** share of heavy, super and cargo flights */
  mix?: { H?: number; S?: number; cargo?: number };
  /** role of the north, centre and south runway: arrivals, departures, mixed, closed */
  rw: [Role, Role, Role];
  /** follow the time of day (all-day mode) */
  daily?: boolean;
  /** ground: stand groups that do not exist or are shut */
  noStands?: string[];
  /** ground: departures look after themselves (first lesson) */
  autoDep?: boolean;
  /** ground: aircraft already on stands at the start */
  parked?: number;
  /** air: arrivals already waiting in the stacks at the start */
  waiting?: number;
  stars: [number, number, number];
  script?: (s: any) => void;
  hint?: (s: any) => Hint | null;
}
export type Role = 'A' | 'D' | 'M' | 'X';
export const RW_NAME = ['北跑道', '中跑道', '南跑道'];

// ------------------------------------------------------------------ flights

const AIRLINES: [string, number][] = [
  ['CX', 34], ['UO', 12], ['HX', 9], ['HB', 4], ['CI', 4], ['BR', 4], ['MU', 4], ['CZ', 3], ['CA', 3], ['SQ', 3], ['TG', 3], ['KE', 2],
  ['NH', 2], ['JL', 2], ['PR', 2], ['VN', 2], ['QF', 1], ['BA', 1], ['EK', 2], ['QR', 1], ['UA', 1], ['AI', 1],
];
const CARGO_AIRLINES = ['CX', 'LD', 'RH', '5X', 'FX', 'CV', 'K4', 'CK'];
const CITIES: Record<Exit, [string, number][]> = {
  // second value: 0 regional, 1 long haul
  E: [['台北', 0], ['高雄', 0], ['東京', 0], ['大阪', 0], ['首爾', 0], ['福岡', 0], ['沖繩', 0], ['札幌', 0], ['洛杉磯', 1], ['溫哥華', 1], ['三藩市', 1]],
  S: [['馬尼拉', 0], ['新加坡', 0], ['吉隆坡', 0], ['雅加達', 0], ['宿霧', 0], ['峇里', 0], ['悉尼', 1], ['墨爾本', 1]],
  W: [['曼谷', 0], ['河內', 0], ['胡志明市', 0], ['三亞', 0], ['清邁', 0], ['倫敦', 1], ['杜拜', 1], ['巴黎', 1], ['德里', 1]],
  N: [['上海', 0], ['北京', 0], ['成都', 0], ['杭州', 0], ['武漢', 0], ['西安', 0]],
};

export class Flights {
  private used = new Set<string>();
  constructor(private rand: () => number, private mix: { H?: number; S?: number; cargo?: number } = {}) {}

  next(o: { cargo?: boolean } = {}): Flight {
    const r = this.rand;
    const cargo = o.cargo ?? r() < (this.mix.cargo ?? 0.1);
    const d = r();
    const dir: Exit = d < 0.36 ? 'E' : d < 0.64 ? 'S' : d < 0.86 ? 'W' : 'N';
    const list = CITIES[dir];
    const [city, far] = list[Math.floor(r() * list.length)];
    let cat: Cat = 'M';
    const pS = this.mix.S ?? 0.04;
    const pH = (this.mix.H ?? 0.4) + (far ? 0.5 : 0);
    const k = r();
    if (cargo) cat = 'H';
    else if (k < pS * (far ? 2 : 0.8)) cat = 'S';
    else if (k < pS + pH) cat = 'H';
    const pick = (a: string[]) => a[Math.floor(r() * a.length)];
    const type = cargo ? pick(['B748F', 'B77F', 'B744F']) : cat === 'S' ? 'A380' : cat === 'H' ? pick(['A350', 'B777', 'A330', 'B787']) : pick(['A321', 'A320', 'B738', 'A20N']);
    const pax = cargo ? 220 : cat === 'S' ? 440 + Math.floor(r() * 50) : cat === 'H' ? 240 + Math.floor(r() * 90) : 140 + Math.floor(r() * 50);
    let code = '';
    do {
      let al: string;
      if (cargo) al = pick(CARGO_AIRLINES);
      else if (cat === 'S') al = pick(['EK', 'SQ', 'BA', 'QF', 'TG']);
      else {
        let w = r() * AIRLINES.reduce((a, q) => a + q[1], 0);
        al = AIRLINES[0][0];
        for (const [c, n] of AIRLINES) if ((w -= n) < 0) { al = c; break; }
        if (cat === 'H' && (al === 'UO' || al === 'HB')) al = 'CX';
      }
      code = `${al}${100 + Math.floor(r() * 880)}`;
    } while (this.used.has(code));
    this.used.add(code);
    return { code, type, cat, cargo, pax, city, dir };
  }
}

// ------------------------------------------------------------------ base simulation

export abstract class BaseSim {
  t = 0;
  dur: number;
  done = false;
  /** passengers (and freight worth) moved */
  carried = 0;
  flights = 0;
  pen = { delay: 0, incident: 0, fuel: 0 };
  mood = { value: 100, text: '航班準時，乘客滿意' };
  alertMsg: { id: number; text: string; tone: 'info' | 'warn' | 'good' } | null = null;
  sfx: string[] = [];
  fx: Fx[] = [];
  hintDone = 0;
  rand: () => number;
  gen: Flights;
  rw: [Role, Role, Role];
  private events: { t: number; fn: () => void }[] = [];
  private alertId = 1;

  constructor(public level: LevelDef) {
    this.dur = level.dur;
    this.rand = rng(level.num * 7919 + (level.pos === 'air' ? 31 : 77) + (level.special ? 501 : 0));
    this.gen = new Flights(this.rand, level.mix);
    this.rw = [...level.rw];
  }

  protected start() {
    this.level.script?.(this);
    this.events.sort((a, b) => a.t - b.t);
  }

  at(t: number, fn: () => void) {
    this.events.push({ t, fn });
    if (this.t > 0) this.events.sort((a, b) => a.t - b.t);
  }

  every(from: number, to: number, gap: number, fn: (i: number) => void) {
    let i = 0;
    for (let t = from; t < to; t += gap * (0.85 + this.rand() * 0.3)) {
      const k = i++;
      this.at(t, () => fn(k));
    }
  }

  alert(text: string, tone: 'info' | 'warn' | 'good' = 'info') {
    this.alertMsg = { id: this.alertId++, text, tone };
    this.sfx.push(tone === 'warn' ? 'alert' : tone === 'good' ? 'good' : 'ping');
  }

  get hour(): number {
    const [a, b] = this.level.clock;
    return (a + ((b - a) * Math.min(this.t, this.dur)) / this.dur) % 24;
  }

  get clockText(): string {
    const h = this.hour;
    const hh = Math.floor(h);
    const mm = Math.floor((h - hh) * 60);
    return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
  }

  /** Traffic through the day: quiet before dawn, a morning bank, a busy afternoon and evening. */
  demand(kind: 'arr' | 'dep'): number {
    if (!this.level.daily) return 1;
    const pts: [number, number, number][] = [
      // hour, arrivals, departures
      [0, 0.45, 0.6], [2, 0.25, 0.3], [5, 0.45, 0.2], [6.5, 1.05, 0.55], [8.5, 0.85, 1.2], [11, 0.95, 1.05], [14, 1.0, 1.0],
      [17, 1.2, 1.05], [19.5, 1.25, 1.1], [22, 1.0, 1.15], [24, 0.45, 0.6],
    ];
    const h = this.hour;
    for (let i = 1; i < pts.length; i++) {
      if (h <= pts[i][0]) {
        const k = (h - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
        const c = kind === 'arr' ? 1 : 2;
        return pts[i - 1][c] + (pts[i][c] - pts[i - 1][c]) * k;
      }
    }
    return 0.5;
  }

  get score(): number {
    return Math.max(0, Math.round((this.carried - this.pen.delay - this.pen.incident - this.pen.fuel) / 10) * 10);
  }

  stars(): number {
    const [a, b, c] = this.level.stars;
    return this.score >= c ? 3 : this.score >= b ? 2 : this.score >= a ? 1 : 0;
  }

  protected feel(dt: number, target: number, text: string) {
    this.mood.value += (clamp(target, 0, 100) - this.mood.value) * Math.min(1, dt / 4);
    this.mood.text = text;
  }

  step(dt: number) {
    if (this.done) return;
    this.t += dt;
    while (this.events.length && this.events[0].t <= this.t) this.events.shift()!.fn();
    this.tick(dt);
    if (this.t >= this.dur) this.done = true;
  }

  protected abstract tick(dt: number): void;
}
