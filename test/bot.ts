// A simple competent player used to calibrate star thresholds.
import { Sim } from '../src/game/sim';
import { NET } from '../src/game/network';

const lastRescue: Record<string, number> = {};
let lastDispatch = -99;
let lastSim: Sim | null = null;
let tb = 0;
const decided = new Set<number>();

export function bot(s: Sim) {
  if (lastSim !== s) {
    lastSim = s;
    lastDispatch = -99;
    tb = 0;
    for (const k in lastRescue) delete lastRescue[k];
  }
  for (const t of s.tapTargets()) if (t.kind === 'alarm' || t.kind === 'psd') t.exec();

  // manual points: set for the next approaching train
  if (s.feat.points) {
    for (const p of NET.points) {
      let best: { d: number; line: string } | null = null;
      for (const tr of s.trains) {
        if (tr.ptsDone.has(p.id)) continue;
        let d = -tr.hs;
        for (let j = tr.ri; j < tr.route.length && j < tr.ri + 4; j++) {
          const q = tr.route[j];
          d += q.e.len;
          if (q.d > 0 && q.e.to === p.node) {
            if (!best || d < best.d) best = { d, line: tr.line };
            break;
          }
        }
      }
      if (best) p.set = best.line === 'A' ? 0 : 1;
    }
  }

  // signals: hold TCL while an express is close behind
  if (s.feat.signals && !s.wind) {
    const near = (names: string[], tail: number) =>
      s.trains.some((t) => {
        if (t.line !== 'A' || t.mission !== 'service') return false;
        const e = t.route[t.ri].e;
        return names.includes(e.name) && (e.len - t.hs < tail || e.station != null);
      });
    for (const sg of NET.signals) {
      if (!s.sigOn(sg)) continue;
      if (sg.id === 'TSY_T') sg.red = near(['AD_TSY', 'AD1'], 5.5);
      if (sg.id === 'J_T') sg.red = near(['BU2', 'BU_AIR'], 9) || near(['BU0'], 0.8);
    }
  }

  for (const tr of s.trains) {
    const z = s.trainZones(tr);
    const clear = z.find((q) => q.kind === 'clear');
    if (clear) clear.exec();
    const dep = z.find((q) => q.kind === 'depot' && q.label === '直飛回廠');
    if (dep) dep.exec();
    const single = z.find((q) => q.kind === 'single');
    if (single && tr.v < 0.01) single.exec();
    const turn = z.find((q) => q.kind === 'turnback');
    if (turn && tr.mission === 'service') {
      const e = tr.route[tr.ri].e;
      if (s.bridgeShut && e.sense * tr.route[tr.ri].d > 0) turn.exec();
      else if (s.wind && tr.line === 'T' && e.name === 'TD10') {
        if (!decided.has(tr.id)) {
          decided.add(tr.id);
          if (tb++ % 3 !== 2) turn.exec();
        }
      } else if (e.name.startsWith('HOK')) decided.delete(tr.id);
    }
  }

  // depot
  for (const d of s.depot.slice()) {
    const z = s.depotZones(d);
    if (!z.length) continue;
    const rescue = z
      .filter((q) => q.kind === 'rescue' && !q.minor && !!s.feat.rescue)
      .map((q) => ({ q, st: NET.st(q.st!) }))
      // keep relief trains for the stations the level is about
      .filter(({ st }) => !Array.isArray(s.feat.rescue) || s.feat.rescue.includes(st.id))
      .filter(({ st }) => {
        return true;
      })
      .filter(({ q, st }) => {
        return s.pressureDir(st.id, d.line, q.dir!) > 0.75 && s.t - (lastRescue[st.id + d.line] || -99) > 7;
      })
      .sort((a, b) => s.pressureDir(b.st.id, d.line, b.q.dir!) - s.pressureDir(a.st.id, d.line, a.q.dir!))[0];
    if (rescue) {
      lastRescue[rescue.st.id + d.line] = s.t;
      rescue.q.exec();
      continue;
    }
    const disp = z.filter((q) => q.kind === 'dispatch');
    if (disp.length && s.t - lastDispatch > 9) {
      const run = s.trains.filter((t) => t.line === d.line && t.mission === 'service').length;
      const want = d.line === 'A' ? 5 : 7;
      if (run < want) {
        lastDispatch = s.t;
        disp[Math.floor(s.t / 9) % 2].exec();
      }
    }
  }
}
