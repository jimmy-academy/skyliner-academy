// Simple competent players for both positions: they run the picture behind the menu, and the
// headless tests use them to check the game and set star targets.
import { AirSim } from './air';
import { FIELD } from './field';
import { GroundSim } from './ground';

const last = new WeakMap<object, number>();

export function airBot(s: AirSim) {
  for (const t of s.taps()) t.exec();
  if (s.wind !== s.dir) s.turnRunways();
  if (s.t - (last.get(s) ?? -9) < 1.2) return; // one drag every 1.2 seconds
  const act = () => last.set(s, s.t);
  // arrivals: emergencies first, then whoever has waited longest and can land soon
  const c = s.planes.filter((p) => p.arr && p.st !== 'final' && s.orderable(p) && (p.sos || p.st !== 'missed' || p.s > 5));
  c.sort((a, b) => b.sos - a.sos || b.age - a.age);
  for (const p of c) {
    let best: { i: number; slot: number; wait: number; wet: boolean } | null = null;
    for (let i = 0; i < 3; i++) {
      const r = s.role(i);
      if (r !== 'A' && r !== 'M' && !(p.sos && r === 'D')) continue;
      const pl = s.plan(p, i);
      const wet = s.stormy(pl.pts);
      const cost = pl.slot + (wet ? 25 : 0) + (r === 'M' ? 2 : 0);
      if (!best || cost < best.slot) best = { i, slot: cost, wait: pl.wait, wet };
    }
    if (!best) continue;
    if (!p.sos && (best.wait > 16 || (best.wet && p.age < 90))) continue;
    s.clear(p, best.i);
    act();
    return;
  }
  // departures: longest wait first, where there is a gap
  for (const q of s.strips) {
    let bi = -1;
    let bw = 14;
    for (let i = 0; i < 3; i++) {
      if (!s.canDepart(i) || s.role(i) === 'X') continue;
      const w = s.depSlot(i, q.f.cat);
      if (w < bw) { bw = w; bi = i; }
    }
    if (bi >= 0) {
      s.depart(q.id, bi);
      act();
      return;
    }
  }

}

export function groundBot(s: GroundSim) {
  for (const t of s.taps()) t.exec();
  if (s.t - (last.get(s) ?? -9) < 1.2) return;
  const act = () => last.set(s, s.t);
  // arrivals without a stand, soonest first
  const a = s.craft.filter((c) => c.arr && !c.stand && s.canPick(c) && (c.st !== 'appr' || c.s > 6)).sort((p, q) => q.sos - p.sos || q.age - p.age);
  for (const c of a) {
    let best: { g: (typeof FIELD.groups)[number]; d: number } | null = null;
    for (const g of s.groups()) {
      const q = s.findStand(c, g);
      if (!q) continue;
      const free = g.stands.filter((x) => !x.ac).length;
      const d = q.r.reduce((t, e) => t + e.len, 0) + (g.remote ? 4 : 0) - free * 0.4;
      if (!best || d < best.d) best = { g, d };
    }
    if (best) {
      s.assign(c, best.g);
      act();
      return;
    }
  }
  // departures: longest wait first, to the shorter queue, and not if the queue is long already
  const d = s.craft.filter((c) => !c.arr && c.st === 'stand' && s.canPick(c)).sort((p, q) => q.age - p.age);
  for (const c of d) {
    let bi = -1;
    let bn = 5;
    for (const i of [1, 2]) {
      const n = s.queue(i);
      if (n === null || s.role(i) === 'X' || !s.entryFor(c, i)) continue;
      const k = n + (s.rw[i] === 'M' ? 1.5 : 0);
      if (k < bn) { bn = k; bi = i; }
    }
    if (bi >= 0) {
      s.release(c, bi);
      act();
      return;
    }
  }
}
