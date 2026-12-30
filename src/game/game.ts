// Game controller: owns the simulation, the camera, pointer input and the
// frame loop, and reports a small HUD snapshot to the React shell.

import { NET, Line } from './network';
import { Renderer, Cam, UI } from './render';
import { Sim, LevelDef, Zone, Train, DepotTrain } from './sim';
import { clamp } from './geom';
import * as audio from './audio';

export interface Hud {
  score: number;
  goals: [number, number, number];
  left: number;
  clock: string;
  mood: { value: number; text: string };
  dur: number;
  speed: number;
  paused: boolean;
  alert: { id: number; text: string; tone: string } | null;
  demo: boolean;
}

type Cand = { kind: 'train'; train: Train; zones: Zone[] } | { kind: 'depot'; dt: DepotTrain; zones: Zone[] };

/** A press that landed on something which cannot be dragged at the moment, and why. */
let refused: string | null = null;

const DEMO: LevelDef = {
  id: 'demo', num: 0, title: '', brief: '', dur: 1e9, run: { A: 5, T: 7 }, depot: { A: 4, T: 5 },
  feat: {}, demand: () => 1, clock: [20.5, 20.5], stars: [1, 2, 3], script: () => {},
};

export class Game {
  r: Renderer;
  sim: Sim;
  /** the network in play (for scripted checks) */
  get net() {
    return NET;
  }
  private netId = 'tcl';
  /** how far the camera centre may be panned (world km) */
  private bounds = { x0: -30, x1: 6, y0: -12, y1: 6 };

  /** After a level starts: if it is on another network, switch map and colours. */
  private syncNet() {
    if (NET.id === this.netId) return;
    this.netId = NET.id;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of NET.nodes) {
      x0 = Math.min(x0, n.x);
      x1 = Math.max(x1, n.x);
      y0 = Math.min(y0, n.y);
      y1 = Math.max(y1, n.y);
    }
    this.bounds = { x0: x0 - 3, x1: x1 + 3, y0: y0 - 3, y1: y1 + 3 };
    this.r.setNet();
    this.r.cam.rot = this.rotFor();
  }

  private rotFor(): number {
    return window.innerHeight >= window.innerWidth ? NET.info.rot.portrait : NET.info.rot.landscape;
  }
  demo = true;
  speed = 1;
  paused = false;
  onHud: (h: Hud) => void = () => {};
  onDone: (s: Sim) => void = () => {};
  private ui: UI = { drag: null, interacting: false, time: 0, demo: true, top: 70, info: null };
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private last = 0;
  private hudAt = 0;
  private reported = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; moved: boolean; cand: Cand | null } | null = null;
  private pinch: { d: number; z: number } | null = null;
  private camT: Cam | null = null;
  private vel = { x: 0, y: 0 };
  private fitZ = 30;
  private wheelAt = 0;
  private pad = { t: 0, b: 0, l: 0, r: 0 };
  private cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.r = new Renderer(canvas);
    this.sim = new Sim(DEMO);
    this.resize(true);
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: K | string, fn: (e: never) => void, opt?: AddEventListenerOptions) => {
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

  // ------------------------------------------------------------ lifecycle

  startLevel(level: LevelDef) {
    this.sim = new Sim(level);
    this.syncNet();
    this.demo = false;
    this.ui.demo = false;
    this.ui.drag = null;
    this.paused = false;
    this.reported = false;
    this.r.invalidate();
    this.fit(true);
    this.pushHud();
  }

  startDemo() {
    this.sim = new Sim(DEMO);
    this.syncNet();
    this.demo = true;
    this.ui.demo = true;
    this.ui.drag = null;
    this.paused = false;
    this.fit(true);
  }

  /** 'auto' follows the game clock: daylight map between dawn and dusk. */
  theme: 'auto' | 'day' | 'night' = 'auto';
  private isDay = false;

  setTheme(mode: 'auto' | 'day' | 'night') {
    this.theme = mode;
    this.applyTheme();
  }

  private applyTheme() {
    const h = this.sim.hour;
    const day = this.theme === 'auto' ? h >= 6.4 && h < 18.4 : this.theme === 'day';
    if (day !== this.isDay) {
      this.isDay = day;
      this.r.setDay(day);
      this.onDay(day);
    }
  }

  onDay: (day: boolean) => void = () => {};

  setSpeed(n: number) {
    this.speed = n;
    this.pushHud();
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.pushHud();
  }

  // ------------------------------------------------------------ camera

  private readInsets() {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    this.pad = {
      t: parseFloat(cs.paddingTop) || 0,
      b: parseFloat(cs.paddingBottom) || 0,
      l: parseFloat(cs.paddingLeft) || 0,
      r: parseFloat(cs.paddingRight) || 0,
    };
    probe.remove();
  }

  private resize(refit: boolean) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const rot = this.rotFor();
    const turned = rot !== this.r.cam.rot;
    this.readInsets();
    this.r.resize(W, H, dpr);
    this.r.cam.rot = rot;
    const f = this.fitCam();
    this.fitZ = f.z;
    if (refit || turned) {
      this.r.cam = f;
      this.camT = null;
    } else this.clampCam(this.r.cam);
  }

  private fitCam(): Cam {
    const { W, H } = this.r;
    const rot = this.rotFor();
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    const add = (x: number, y: number) => {
      const u = x * cs - y * sn;
      const v = x * sn + y * cs;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    };
    for (const n of NET.nodes) add(n.x, n.y);
    for (const st of NET.stations) {
      const o = (st.offMax + 1.0) * st.side; // room for the name beside each station
      add(st.x + st.nx * o, st.y + st.ny * o);
    }
    add(NET.chip.A.x, NET.chip.A.y);
    add(NET.chip.T.x, NET.chip.T.y);
    add(NET.depotLabel.x, NET.depotLabel.y);
    if (NET.id === 'tcl') add(-24.3, -2.9); // keep the airport terminal and runways in the frame
    // room for the HUD pill (and, on East Rail, the alert under it) and for the mood chip
    const pt = this.pad.t + (NET.id === 'tcl' ? 72 : 112);
    const pb = this.pad.b + (NET.id === 'tcl' ? 54 : 78);
    // the Light Rail loop carries its stop names on the outside, both sides
    const wide = NET.id === 'lrt' ? 46 : 0;
    const pl = this.pad.l + 22 + wide;
    const pr = this.pad.r + 22 + wide;
    const z = Math.min((W - pl - pr) / (u1 - u0), (H - pt - pb) / (v1 - v0));
    const uc = (u0 + u1) / 2 - (pl + (W - pl - pr) / 2 - W / 2) / z;
    const vc = (v0 + v1) / 2 - (pt + (H - pt - pb) / 2 - H / 2) / z;
    return { cx: uc * cs + vc * sn, cy: -uc * sn + vc * cs, z, rot };
  }

  fit(instant = false) {
    const f = this.fitCam();
    if (instant) {
      this.r.cam = f;
      this.camT = null;
    } else this.camT = f;
    this.vel.x = this.vel.y = 0;
  }

  private clampCam(c: Cam) {
    c.z = clamp(c.z, this.fitZ * 0.75, 260);
    c.cx = clamp(c.cx, this.bounds.x0, this.bounds.x1);
    c.cy = clamp(c.cy, this.bounds.y0, this.bounds.y1);
  }

  private panBy(dx: number, dy: number) {
    const c = this.r.cam;
    const cs = Math.cos(c.rot);
    const sn = Math.sin(c.rot);
    c.cx -= (dx * cs + dy * sn) / c.z;
    c.cy -= (-dx * sn + dy * cs) / c.z;
    this.clampCam(c);
  }

  private zoomAt(x: number, y: number, z: number) {
    const c = this.r.cam;
    const before = this.r.s2w(x, y);
    c.z = clamp(z, this.fitZ * 0.75, 260);
    const after = this.r.s2w(x, y);
    c.cx += before.x - after.x;
    c.cy += before.y - after.y;
    this.clampCam(c);
  }

  // ------------------------------------------------------------ input

  private pos(e: PointerEvent | WheelEvent) {
    const b = this.canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  private pick(x: number, y: number): Cand | null {
    refused = null;
    if (this.demo || this.sim.done) return null;
    const near: { d: number; c: () => Cand | null }[] = [];
    for (const tr of this.sim.trains) {
      const a = this.r.w2s(tr.x, tr.y);
      const h = this.r.w2s(tr.hx, tr.hy);
      const d = Math.min(Math.hypot(a.x - x, a.y - y), Math.hypot(h.x - x, h.y - y));
      if (d < 32) {
        near.push({
          d,
          c: () => {
            const zones = this.sim.trainZones(tr);
            return zones.length ? { kind: 'train', train: tr, zones } : null;
          },
        });
      }
    }
    for (const line of ['A', 'T'] as Line[]) {
      const p = this.r.w2s(NET.chip[line].x, NET.chip[line].y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 34) {
        near.push({
          d: d * 0.8,
          c: () => {
            const dt = this.sim.depotReady(line)[0];
            if (!dt) return null;
            const zones = this.sim.depotZones(dt);
            return zones.length ? { kind: 'depot', dt, zones } : null;
          },
        });
      }
    }
    near.sort((a, b) => a.d - b.d);
    for (const n of near) {
      const c = n.c();
      if (c) return c;
    }
    // nothing draggable under the finger: remember why, in case the player tries to drag
    refused = null;
    let bd = 26;
    for (const tr of this.sim.trains) {
      const a = this.r.w2s(tr.x, tr.y);
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bd) {
        bd = d;
        refused = this.sim.whyNot(tr);
      }
    }
    return null;
  }

  private down(e: PointerEvent) {
    audio.unlock();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    this.camT = null;
    this.vel.x = this.vel.y = 0;
    if (this.pointers.size === 2) {
      if (this.ui.drag) audio.play('cancel');
      this.ui.drag = null;
      this.press = null;
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: this.r.cam.z };
    } else if (this.pointers.size === 1) {
      this.press = { x: p.x, y: p.y, moved: false, cand: this.paused ? null : this.pick(p.x, p.y) };
    }
  }

  private move(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const p = this.pos(e);
    if (this.pointers.size >= 2 && this.pinch) {
      const [a0, b0] = [...this.pointers.values()];
      const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
      this.pointers.set(e.pointerId, p);
      const [a, b] = [...this.pointers.values()];
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      this.panBy(m.x - m0.x, m.y - m0.y);
      this.zoomAt(m.x, m.y, (this.pinch.z * d) / this.pinch.d);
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
      if (!pr.cand && refused) {
        this.sim.alert(refused, 'info');
        refused = null;
      }
      if (pr.cand) {
        this.beginDrag(pr.cand, p.x, p.y);
        return;
      }
    }
    if (pr.moved) {
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      this.panBy(dx, dy);
      this.vel.x = this.vel.x * 0.6 + dx * 0.4 * 60;
      this.vel.y = this.vel.y * 0.6 + dy * 0.4 * 60;
    }
  }

  private up(e: PointerEvent, cancelled = false) {
    if (!this.pointers.has(e.pointerId)) return;
    audio.unlock();
    const p = this.pos(e);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.ui.drag) {
      const d = this.ui.drag;
      if (d.hot && !cancelled) {
        d.hot.exec();
        audio.play('drop');
      } else audio.play('cancel');
      this.ui.drag = null;
      this.press = null;
      return;
    }
    const pr = this.press;
    this.press = null;
    if (!pr) return;
    if (!pr.moved && !cancelled) this.tap(p.x, p.y);
    else if (this.pointers.size > 0) this.vel.x = this.vel.y = 0;
  }

  private tap(x: number, y: number) {
    if (this.demo || this.paused || this.sim.done) return;
    let best: { d: number; exec: () => void } | null = null;
    for (const t of this.sim.tapTargets()) {
      const p = this.r.w2s(t.x, t.y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 34 && (!best || d < best.d)) best = { d, exec: t.exec };
    }
    if (best) {
      best.exec();
      return;
    }
    // otherwise: a tap on a train shows who is on board and how they are doing
    let near: { d: number; id: number } | null = null;
    for (const tr of this.sim.trains) {
      const p = this.r.w2s(tr.x, tr.y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 30 && (!near || d < near.d)) near = { d, id: tr.id };
    }
    this.ui.info = near ? { id: near.id, until: this.ui.time + 7 } : null;
    if (near) audio.play('pick');
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const p = this.pos(e);
    this.camT = null;
    this.wheelAt = performance.now();
    this.zoomAt(p.x, p.y, this.r.cam.z * Math.exp(-e.deltaY * 0.0016));
  }

  private beginDrag(c: Cand, x: number, y: number) {
    const src = c.kind === 'train' ? { x: c.train.x, y: c.train.y } : NET.chip[c.dt.line];
    this.ui.drag = { sx: src.x, sy: src.y, px: x, py: y, zones: c.zones, hot: null, near: null, line: c.kind === 'train' ? c.train.line : c.dt.line };
    audio.play('pick');
    this.pushHud();
    // Keep the player's view. Only if almost nothing can be dropped on from here, show the whole line;
    // otherwise far stations are reached by dragging to the edge of the screen, which scrolls the map.
    const m = 36;
    const seen = c.zones.filter((zn) => {
      const p = this.r.w2s(zn.x, zn.y);
      return p.x >= m && p.x <= this.r.W - m && p.y >= this.pad.t + 70 && p.y <= this.r.H - m;
    }).length;
    if (seen < Math.min(3, c.zones.length)) this.camT = this.fitCam();
    this.updateHot();
  }

  /** While dragging, holding the finger near an edge of the screen scrolls the map that way. */
  private edgeScroll(dt: number) {
    const d = this.ui.drag;
    if (!d || this.camT) return;
    const W = this.r.W;
    const H = this.r.H;
    const m = 46;
    const top = this.pad.t + 96;
    const push = (v: number, lo: number, hi: number) => (v < lo ? (v - lo) / m : v > hi ? (v - hi) / m : 0);
    const vx = clamp(push(d.px, m, W - m), -1, 1);
    const vy = clamp(push(d.py, top, H - this.pad.b - 64), -1, 1);
    if (!vx && !vy) return;
    const sp = 420 * dt;
    this.panBy(-vx * sp, -vy * sp);
  }

  private updateHot() {
    const d = this.ui.drag;
    if (!d) return;
    if (d.sx !== undefined && this.press?.cand?.kind === 'train') {
      d.sx = this.press.cand.train.x;
      d.sy = this.press.cand.train.y;
    }
    // 1. the station nearest the finger opens out into its direction targets
    let near: string | null = null;
    let nd = 46;
    const seenSt = new Set<string>();
    for (const zn of d.zones) {
      if (!Renderer.stationZone(zn) || seenSt.has(zn.st!)) continue;
      seenSt.add(zn.st!);
      const st = NET.st(zn.st!);
      const p = this.r.w2s(st.x, st.y);
      const dist = Math.hypot(p.x - d.px, p.y - d.py);
      if (dist < nd) {
        nd = dist;
        near = zn.st!;
      }
    }
    d.near = near;
    // 2. among that station's targets and the other (labelled) ones, the closest wins
    let best: Zone | null = null;
    let bd = 56;
    for (const zn of d.zones) {
      const stz = Renderer.stationZone(zn);
      if (stz && zn.st !== near) continue;
      const p = this.r.zonePos(zn);
      let dist = Math.hypot(p.x - d.px, p.y - d.py);
      // on the station itself, lean towards the platform that needs a train
      if (stz && !zn.minor) dist -= 8;
      if (dist < bd) {
        bd = dist;
        best = zn;
      }
    }
    if (best !== d.hot) {
      // show the way the train would take, including where it turns round
      if (best && !best.route && best.preview) best.route = best.preview();
      d.hot = best;
      if (best) audio.play('pick');
    }
  }

  // ------------------------------------------------------------ loop

  private pushHud() {
    const s = this.sim;
    this.onHud({
      score: s.score,
      goals: s.level.stars,
      left: Math.max(0, s.dur - s.t),
      clock: s.clockText,
      mood: { value: Math.round(s.mood.value), text: s.mood.text },
      dur: s.dur,
      speed: this.speed,
      paused: this.paused,
      // while a train is being dragged the top of the screen belongs to the drop readout
      alert: this.ui.drag ? null : s.alertMsg,
      demo: this.demo,
    });
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const sim = this.sim;
    if (!this.paused && !sim.done) {
      const sdt = dt * (this.demo ? 1 : this.speed);
      const n = Math.max(1, Math.ceil(sdt / 0.04));
      for (let i = 0; i < n; i++) sim.step(sdt / n);
    }
    if (sim.sfx.length) {
      if (!this.demo) for (const s of new Set(sim.sfx)) audio.play(s);
      sim.sfx.length = 0;
    }
    if (sim.fx.length) {
      for (const f of sim.fx) f.t += dt;
      sim.fx = sim.fx.filter((f) => f.t < 1.3);
    }
    if (this.ui.drag) {
      this.edgeScroll(dt);
      this.updateHot();
    }

    // camera
    const cam = this.r.cam;
    if (this.camT) {
      const k = 1 - Math.exp(-dt * 7);
      cam.cx += (this.camT.cx - cam.cx) * k;
      cam.cy += (this.camT.cy - cam.cy) * k;
      cam.z *= Math.pow(this.camT.z / cam.z, k);
      if (Math.abs(this.camT.z / cam.z - 1) < 0.002 && Math.hypot(this.camT.cx - cam.cx, this.camT.cy - cam.cy) * cam.z < 0.6) {
        cam.cx = this.camT.cx;
        cam.cy = this.camT.cy;
        cam.z = this.camT.z;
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
    this.ui.top = this.pad.t + 62;
    this.ui.interacting =
      !!this.camT || (this.pointers.size > 0 && !this.ui.drag) || Math.abs(this.vel.x) > 4 || Math.abs(this.vel.y) > 4 || now - this.wheelAt < 160;
    this.r.draw(sim, this.ui);

    if (now - this.hudAt > 160) {
      this.hudAt = now;
      this.pushHud();
    }
    if (sim.done && !this.reported && !this.demo) {
      this.reported = true;
      this.ui.drag = null;
      this.onDone(sim);
    }
  };
}
