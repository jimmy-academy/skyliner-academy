// Controller: owns the simulation, the camera and touch input; drives the frame loop and
// reports a small snapshot for the HUD.

import { clamp } from '../game/geom';
import * as audio from '../game/audio';
import { AirSim } from './air';
import { BaseSim, LevelDef, Zone } from './base';
import { airBot, groundBot } from './bot';
import { GroundSim } from './ground';
import { LEVELS } from './levels';
import { Cam, Renderer, STRIP, UI } from './render';

export interface Hud {
  score: number;
  goals: [number, number, number];
  left: number;
  dur: number;
  clock: string;
  mood: { value: number; text: string };
  speed: number;
  paused: boolean;
  demo: boolean;
  alert: { id: number; text: string; tone: string } | null;
  /** air only: landing direction in use and the one the wind asks for */
  wind: { dir: number; want: number } | null;
}

interface Cand { id: number; strip: boolean; x: number; y: number }

const BOX = {
  air: { x0: -27, x1: 27, y0: -21, y1: 58 },
  ground: { x0: -4.5, x1: 4.3, y0: -2.55, y1: 3.1 },
};

const makeSim = (l: LevelDef): AirSim | GroundSim => (l.pos === 'air' ? new AirSim(l) : new GroundSim(l));

export class Game {
  sim: AirSim | GroundSim;
  r: Renderer;
  demo = true;
  speed = 1;
  paused = false;
  theme: 'auto' | 'day' | 'night' = 'auto';
  onHud: (h: Hud) => void = () => {};
  onDone: (s: BaseSim) => void = () => {};
  onDay: (d: boolean) => void = () => {};
  ui: UI = { drag: null, interacting: false, time: 0, demo: true, top: 70, bottom: 0, info: null };
  private isDay = false;
  private raf = 0;
  private last = 0;
  private hudAt = 0;
  private botAt = 0;
  private reported = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; moved: boolean; cand: Cand | null; no: string | null } | null = null;
  private pinch: { d: number; z: number } | null = null;
  private camT: Cam | null = null;
  private vel = { x: 0, y: 0 };
  private fitZ = 7;
  private wheelAt = 0;
  private planAt = 0;
  private pad = { t: 0, b: 0, l: 0, r: 0 };
  private cleanup: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.r = new Renderer(canvas);
    this.sim = makeSim(LEVELS[2]);
    this.warm();
    this.resize(true);
    const on = (el: HTMLElement | Window, ev: string, fn: (e: never) => void, opt?: AddEventListenerOptions) => {
      el.addEventListener(ev, fn as EventListener, opt);
      this.cleanup.push(() => el.removeEventListener(ev, fn as EventListener, opt));
    };
    on(canvas, 'pointerdown', (e: PointerEvent) => this.down(e));
    on(canvas, 'pointermove', (e: PointerEvent) => this.move(e));
    on(canvas, 'pointerup', (e: PointerEvent) => this.up(e));
    on(canvas, 'pointercancel', (e: PointerEvent) => this.up(e, true));
    on(canvas, 'wheel', (e: WheelEvent) => this.wheel(e), { passive: false });
    on(window, 'resize', () => this.resize(false));
    on(window, 'orientationchange', () => setTimeout(() => this.resize(true), 120));
    for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) on(window, ev, (e: Event) => e.preventDefault(), { passive: false });
    on(canvas, 'contextmenu', (e: Event) => e.preventDefault());
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
  }

  // ---------------------------------------------------------------- lifecycle

  private use(s: AirSim | GroundSim, demo: boolean) {
    this.sim = s;
    this.demo = this.ui.demo = demo;
    this.ui.drag = null;
    this.ui.info = null;
    this.press = null;
    this.paused = false;
    this.reported = false;
    this.r.setPos(s.level.pos);
    this.resize(true);
    this.pushHud();
  }

  startLevel(l: LevelDef) {
    this.use(makeSim(l), false);
  }

  /** The picture behind the menu: a shift that plays itself. */
  startDemo(pos: 'air' | 'ground') {
    this.sim = makeSim(LEVELS.find((l) => l.pos === pos && l.num === 3)!);
    this.warm();
    this.use(this.sim, true);
  }

  private warm() {
    for (let i = 0; i < 1400; i++) {
      this.sim.step(0.05);
      if (i % 5 === 0) this.bot();
    }
    this.sim.fx.length = this.sim.sfx.length = 0;
  }

  private bot() {
    if (this.sim instanceof AirSim) airBot(this.sim);
    else groundBot(this.sim);
  }

  setTheme(m: 'auto' | 'day' | 'night') {
    this.theme = m;
    this.applyTheme(true);
  }

  private applyTheme(force = false) {
    const h = this.sim.hour;
    const day = this.theme === 'auto' ? h >= 6.4 && h < 18.4 : this.theme === 'day';
    if (day === this.isDay && !force) return;
    this.isDay = day;
    this.r.setDay(day);
    this.onDay(day);
  }

  setSpeed(n: number) {
    this.speed = n;
    this.pushHud();
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.pushHud();
  }

  turnRunways() {
    if (this.sim instanceof AirSim && !this.paused) this.sim.turnRunways();
  }

  // ---------------------------------------------------------------- camera

  private resize(refit: boolean) {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    this.pad = { t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
    probe.remove();
    this.r.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 3));
    const f = this.fitCam();
    this.fitZ = f.z;
    if (refit || f.rot !== this.r.cam.rot) {
      this.r.cam = f;
      this.camT = null;
    } else this.clampCam();
    this.ui.top = this.pad.t + 62;
    this.ui.bottom = this.pad.b;
  }

  private fitCam(): Cam {
    const { W, H } = this.r;
    const pos = this.sim.level.pos;
    const b = BOX[pos];
    const upright = H >= W;
    // the airfield is long and narrow: on an upright phone east is at the top
    const rot = pos === 'ground' && upright ? -Math.PI / 2 : 0;
    const bw = rot ? b.y1 - b.y0 : b.x1 - b.x0;
    const bh = rot ? b.x1 - b.x0 : b.y1 - b.y0;
    const pt = this.pad.t + (upright ? 100 : 60);
    const pb = this.pad.b + (pos === 'air' ? 112 : 62);
    const pl = this.pad.l + 8;
    const pr = this.pad.r + 8;
    const z = Math.min((W - pl - pr) / bw, (H - pt - pb) / bh);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const sx = (pl - pr) / 2 / z;
    const sy = (pt - pb) / 2 / z;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return { cx: cx - (sx * c + sy * s), cy: cy - (-sx * s + sy * c), z, rot };
  }

  fit() {
    this.camT = this.fitCam();
    this.vel.x = this.vel.y = 0;
  }

  private clampCam() {
    const c = this.r.cam;
    const b = BOX[this.sim.level.pos];
    c.z = clamp(c.z, this.fitZ * 0.75, this.fitZ * (this.sim.level.pos === 'air' ? 8 : 4.5));
    c.cx = clamp(c.cx, b.x0 * 1.2, b.x1 * 1.2);
    c.cy = clamp(c.cy, b.y0 * 1.3, b.y1 * 1.2);
  }

  private panBy(dx: number, dy: number) {
    const c = this.r.cam;
    const cs = Math.cos(c.rot);
    const sn = Math.sin(c.rot);
    c.cx -= (dx * cs + dy * sn) / c.z;
    c.cy -= (-dx * sn + dy * cs) / c.z;
    this.clampCam();
  }

  private zoomAt(x: number, y: number, z: number) {
    const a = this.r.s2w(x, y);
    const c = this.r.cam;
    c.z = clamp(z, this.fitZ * 0.75, this.fitZ * (this.sim.level.pos === 'air' ? 8 : 4.5));
    const b = this.r.s2w(x, y);
    c.cx += a.x - b.x;
    c.cy += a.y - b.y;
    this.clampCam();
  }

  // ---------------------------------------------------------------- touch

  private posOf(e: { clientX: number; clientY: number }) {
    const b = this.canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  private pick(x: number, y: number): { cand: Cand | null; no: string | null } {
    const s = this.sim;
    if (this.demo || s.done) return { cand: null, no: null };
    let best: Cand | null = null;
    let bd = 30;
    let no: string | null = null;
    let nd = 26;
    const near = (wx: number, wy: number) => {
      const p = this.r.w2s(wx, wy);
      return Math.hypot(p.x - x, p.y - y);
    };
    if (s instanceof AirSim) {
      for (let i = 0; i < Math.min(STRIP.max, s.strips.length); i++) {
        const r = this.r.stripRect(i, this.ui);
        if (x > r.x - 3 && x < r.x + r.w + 3 && y > r.y - 6 && y < r.y + r.h + 6) return { cand: { id: s.strips[i].id, strip: true, x, y }, no: null };
      }
      for (const p of s.planes) {
        let d = near(p.x, p.y);
        if (s.orderable(p)) {
          if (p.sos) d -= 8;
          if (p.st === 'final') d += 6; // prefer one that still needs an order
          if (d < bd) { bd = d; best = { id: p.id, strip: false, x, y }; }
        } else if (d < nd) {
          nd = d;
          no = p.arr ? `${p.f.code} 已進入最後階段，唔可以改` : `${p.f.code} 已經離場`;
        }
      }
    } else {
      for (const c of s.craft) {
        const d = near(c.x, c.y);
        if (s.canPick(c)) {
          const k = d - (c.arr && !c.stand ? 6 : 0);
          if (k < bd) { bd = k; best = { id: c.id, strip: false, x, y }; }
        } else if (d < nd) {
          nd = d;
          no = c.stuck ? `${c.f.code} 故障：點擊派拖車` : c.st === 'stand' ? (c.order >= 0 ? `${c.f.code} 正等候推出` : `${c.f.code} 仲未準備好`) : c.queued ? `${c.f.code} 已在跑道口排隊` : null;
        }
      }
    }
    return { cand: best, no: best ? null : no };
  }

  private down(e: PointerEvent) {
    audio.unlock();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const p = this.posOf(e);
    this.pointers.set(e.pointerId, p);
    this.camT = null;
    this.vel.x = this.vel.y = 0;
    if (this.pointers.size === 2) {
      if (this.ui.drag) audio.play('cancel');
      this.ui.drag = null;
      this.press = null;
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: this.r.cam.z };
    } else if (this.pointers.size === 1) this.press = { x: p.x, y: p.y, moved: false, ...(this.paused ? { cand: null, no: null } : this.pick(p.x, p.y)) };
  }

  private move(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const p = this.posOf(e);
    if (this.pointers.size >= 2 && this.pinch) {
      const [a0, b0] = [...this.pointers.values()];
      this.pointers.set(e.pointerId, p);
      const [a, b] = [...this.pointers.values()];
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.panBy(m.x - (a0.x + b0.x) / 2, m.y - (a0.y + b0.y) / 2);
      this.zoomAt(m.x, m.y, (this.pinch.z * (Math.hypot(a.x - b.x, a.y - b.y) || 1)) / this.pinch.d);
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (this.ui.drag) {
      this.ui.drag.px = p.x;
      this.ui.drag.py = p.y;
      this.updateHot();
      return;
    }
    const pr = this.press;
    if (!pr) return;
    if (!pr.moved && Math.hypot(p.x - pr.x, p.y - pr.y) > 7) {
      pr.moved = true;
      if (pr.cand && this.begin(pr.cand, p.x, p.y)) return;
      if (pr.no) this.sim.alert(pr.no);
    }
    if (pr.moved) {
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      this.panBy(dx, dy);
      this.vel.x = this.vel.x * 0.6 + dx * 24;
      this.vel.y = this.vel.y * 0.6 + dy * 24;
    }
  }

  private zonesOf(c: { id: number; strip: boolean }): Zone[] {
    return this.sim instanceof AirSim ? this.sim.zones(c.id, c.strip) : this.sim.zones(c.id);
  }

  private begin(c: Cand, x: number, y: number): boolean {
    const zones = this.zonesOf(c);
    if (!zones.length) {
      this.sim.alert(this.sim instanceof GroundSim ? '暫時冇合適嘅空位' : '暫時冇跑道可用', 'warn');
      return false;
    }
    this.ui.drag = { strip: c.strip, id: c.id, px: x, py: y, zones, hot: null, near: false, free: null, path: null, wet: false };
    this.ui.info = null;
    audio.play('pick');
    this.pushHud();
    this.updateHot();
    return true;
  }

  private updateHot() {
    const d = this.ui.drag;
    if (!d) return;
    const s = this.sim;
    let best: Zone | null = null;
    let bd = this.sim.level.pos === 'air' ? 36 : 52;
    if (s instanceof AirSim) {
      const c = this.r.w2s(0, 0);
      const reach = d.near ? 104 : 74;
      d.near = Math.abs(d.px - c.x) < reach && Math.abs(d.py - c.y) < reach;
    }
    for (const z of d.zones) {
      if (z.runway !== undefined && s instanceof AirSim && !d.near) continue;
      const p = this.r.zonePos(z, d.zones);
      const wide = z.runway !== undefined || s instanceof GroundSim;
      const dist = Math.hypot((p.x - d.px) * (wide ? 0.55 : 1), p.y - d.py);
      if (dist < bd) {
        bd = dist;
        best = z;
      }
    }
    const now = performance.now();
    const fresh = best !== d.hot || now - this.planAt > 300;
    if (best !== d.hot && best) audio.play('pick');
    d.hot = best;
    if (!fresh && best) return;
    if (best) {
      this.planAt = now;
      d.path = best.path?.() || null;
      d.wet = !!d.path && s instanceof AirSim && s.stormy(d.path);
      d.free = null;
      return;
    }
    d.path = null;
    d.free = null;
    // anywhere else on the map: fly there
    if (!(s instanceof AirSim) || d.strip || d.near) return;
    const p = s.planes.find((q) => q.id === d.id);
    if (!p) return;
    const o = this.r.w2s(p.x, p.y);
    if (Math.hypot(o.x - d.px, o.y - d.py) < 32 || d.py < this.ui.top + 36) return;
    const to = this.r.s2w(d.px, d.py);
    const path = s.vectorPath(p, to);
    d.free = { to, path, wet: s.stormy(path) };
  }

  private up(e: PointerEvent, cancelled = false) {
    if (!this.pointers.has(e.pointerId)) return;
    audio.unlock();
    const p = this.posOf(e);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    const d = this.ui.drag;
    if (d) {
      this.ui.drag = null;
      this.press = null;
      if (d.hot && !cancelled) {
        d.hot.exec();
        audio.play('drop');
      } else if (d.free && !cancelled && this.sim instanceof AirSim) {
        const q = this.sim.planes.find((o) => o.id === d.id);
        if (q) this.sim.vector(q, d.free.to);
        audio.play('drop');
      } else audio.play('cancel');
      return;
    }
    const pr = this.press;
    this.press = null;
    if (pr && !pr.moved && !cancelled) this.tap(p.x, p.y);
  }

  private tap(x: number, y: number) {
    const s = this.sim;
    if (this.demo || this.paused || s.done) return;
    let best: { d: number; exec: () => void } | null = null;
    for (const t of s.taps()) {
      const p = this.r.w2s(t.x, t.y);
      // the icon floats just above the aircraft
      const d = Math.min(Math.hypot(p.x - x, p.y - y), Math.hypot(p.x - x, p.y - 22 - y));
      if (d < 32 && (!best || d < best.d)) best = { d, exec: t.exec };
    }
    if (best) {
      best.exec();
      return;
    }
    let near: { d: number; id: number } | null = null;
    for (const o of s instanceof AirSim ? s.planes : s.craft) {
      const p = this.r.w2s(o.x, o.y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 28 && (!near || d < near.d)) near = { d, id: o.id };
    }
    this.ui.info = near ? { id: near.id, until: this.ui.time + 7 } : null;
    if (near) audio.play('pick');
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const p = this.posOf(e);
    this.camT = null;
    this.wheelAt = performance.now();
    this.zoomAt(p.x, p.y, this.r.cam.z * Math.exp(-e.deltaY * 0.0016));
  }

  // ---------------------------------------------------------------- frame

  private pushHud() {
    const s = this.sim;
    this.onHud({
      score: s.score, goals: s.level.stars, left: Math.max(0, s.dur - s.t), dur: s.dur, clock: s.clockText,
      mood: { value: Math.round(s.mood.value), text: s.mood.text }, speed: this.speed, paused: this.paused, demo: this.demo,
      alert: this.ui.drag ? null : s.alertMsg,
      wind: s instanceof AirSim ? { dir: s.dir, want: s.wind } : null,
    });
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const s = this.sim;
    if (!this.paused && !s.done) {
      const sdt = dt * (this.demo ? 1 : this.speed);
      const n = Math.max(1, Math.ceil(sdt / 0.05));
      for (let i = 0; i < n; i++) s.step(sdt / n);
      if (this.demo && now - this.botAt > 260) {
        this.botAt = now;
        this.bot();
      }
    }
    if (this.demo && s.done) this.startDemo(s.level.pos);
    if (s.sfx.length) {
      if (!this.demo) for (const q of new Set(s.sfx)) audio.play(q);
      s.sfx.length = 0;
    }
    for (const f of s.fx) f.t += dt;
    s.fx = s.fx.filter((f) => f.t < 1.4);
    const d = this.ui.drag;
    if (d) {
      // the aircraft may have moved on, or a runway shut, since the drag began
      const list = this.zonesOf(d);
      if (!list.length) {
        this.ui.drag = null;
        audio.play('cancel');
      } else {
        d.zones = list;
        if (d.hot) d.hot = list.find((q) => q.key === d.hot!.key) || null;
        this.updateHot();
      }
    }
    const c = this.r.cam;
    if (this.camT) {
      const k = 1 - Math.exp(-dt * 7);
      c.cx += (this.camT.cx - c.cx) * k;
      c.cy += (this.camT.cy - c.cy) * k;
      c.z *= Math.pow(this.camT.z / c.z, k);
      if (Math.abs(this.camT.z / c.z - 1) < 0.002 && Math.hypot(this.camT.cx - c.cx, this.camT.cy - c.cy) * c.z < 0.6) {
        this.r.cam = { ...this.camT };
        this.camT = null;
      }
    } else if (this.pointers.size === 0 && (Math.abs(this.vel.x) > 4 || Math.abs(this.vel.y) > 4)) {
      this.panBy(this.vel.x * dt, this.vel.y * dt);
      const f = Math.exp(-dt * 4.2);
      this.vel.x *= f;
      this.vel.y *= f;
    } else if (this.pointers.size === 0) this.vel.x = this.vel.y = 0;
    this.applyTheme();
    this.ui.time += dt;
    if (this.ui.info && this.ui.time > this.ui.info.until) this.ui.info = null;
    this.ui.interacting = !!this.camT || (this.pointers.size > 0 && !this.ui.drag) || Math.abs(this.vel.x) > 4 || Math.abs(this.vel.y) > 4 || now - this.wheelAt < 160;
    this.r.draw(s, this.ui);
    if (now - this.hudAt > 160) {
      this.hudAt = now;
      this.pushHud();
    }
    if (s.done && !this.reported && !this.demo) {
      this.reported = true;
      this.ui.drag = null;
      this.onDone(s);
    }
  };
}
